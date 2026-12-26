"""Local scan pipeline. No score data or filenames are sent to another host."""
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from zipfile import ZipFile
import math
import os
import re
import subprocess
import time

ROOT = Path(__file__).resolve().parent
DEFAULT_HOME = ROOT/'build-tools'/'omr'/'portable'/'Audiveris'
MAX_PAGES = 12
MAX_XML = 8 * 1024**2


class ScanError(Exception):
    """A reason that can safely be shown in the practice room."""


def split_input(data, options):
    sizes = options.get('sizes') if isinstance(options, dict) else None
    if (not isinstance(sizes, list) or not 1 <= len(sizes) <= MAX_PAGES
            or not all(type(i) is int and i > 0 for i in sizes)
            or sum(sizes) != len(data) or len(data) > 32*1024**2):
        raise ScanError('请选择至多 12 张图片或一份 PDF，总大小不超过 32 MB。')
    chunks = []
    start = 0
    for size in sizes:
        part = data[start:start+size]
        if part.startswith(b'%PDF-'):
            if len(sizes) != 1:
                raise ScanError('请单独打开 PDF，不要与图片混选。')
        elif not part.startswith((b'\x89PNG\r\n\x1a\n', b'\xff\xd8\xff')):
            raise ScanError('请使用 JPG、PNG 或 PDF，其他格式请先转换。')
        chunks.append(part)
        start += size
    return chunks


def pdf_pages(data):
    # Render with PDFium; never run document scripts or open embedded links.
    import pypdfium2 as pdf
    try:
        with pdf.PdfDocument(data) as doc:
            if not 1 <= len(doc) <= MAX_PAGES:
                raise ScanError('一次可识别 1–12 页 PDF，请先按章节拆分。')
            for i in range(len(doc)):
                page = doc[i]
                try:
                    w, h = page.get_size()
                    if not 0 < min(w, h) or not math.isfinite(max(w,h)) or max(w,h) > 10*min(w,h):
                        raise ScanError('PDF 页尺寸异常，请另存为普通谱页。')
                    # Avoid a second interpolation for single full-page scans.
                    scale = 2450 / max(w,h)
                    obj = list(page.get_objects(max_depth=1))
                    if len(obj) == 1 and obj[0].type == pdf.raw.FPDF_PAGEOBJ_IMAGE:
                        iw, ih = obj[0].get_px_size()
                        if (1000 <= max(iw,ih) <= 3400 and abs(iw*h/(ih*w)-1) < .002):
                            scale = min(iw/w, ih/h)
                    bitmap = page.render(scale=scale, grayscale=True)
                    try:
                        yield bitmap.to_pil().convert('L')
                    finally:
                        bitmap.close()
                finally:
                    page.close()
    except ScanError:
        raise
    except Exception as exc:
        raise ScanError('PDF 无法读取。请检查文件是否损坏或加密，或将每页另存为图片。') from exc


def images(files):
    from PIL import Image, ImageOps
    if files[0].startswith(b'%PDF-'):
        yield from pdf_pages(files[0])
        return
    for i, data in enumerate(files, 1):
        try:
            with Image.open(BytesIO(data), formats=('JPEG', 'PNG')) as image:
                if image.width*image.height > 24_000_000 or max(image.size) > 12000:
                    raise ScanError(f'第 {i} 页分辨率太高，请缩小到 2400 万像素以下。')
                ImageOps.exif_transpose(image, in_place=True)
                if image.has_transparency_data:
                    rgba = image.convert('RGBA')
                    gray = Image.new('L', image.size, 255)
                    gray.paste(rgba.convert('L'), mask=rgba.getchannel('A'))
                else:
                    gray = image.convert('L')
                gray.thumbnail((3400, 3400), Image.Resampling.LANCZOS)
        except (Image.DecompressionBombError, OSError, ValueError, SyntaxError) as exc:
            raise ScanError(f'无法读取第 {i} 页，请重新导出 JPG 或 PNG。') from exc
        yield gray


def prepare(files, dest, notify):
    from PIL import Image, ImageOps
    from statistics import median
    from omr_grid import grid
    pages, binary = [], []
    for index, page in enumerate(images(files), 1):
        notify(index, f'检查谱页 · 第 {index} 页')
        if min(page.size) < 150 or max(page.size) < 500:
            raise ScanError(f'第 {index} 页过小，请提供清晰原图。')
        lo, hi = page.getextrema()
        if hi-lo < 30:
            raise ScanError(f'第 {index} 页看起来是空白页，请移除后重试。')
        if hi < 220 or lo > 70:
            page = ImageOps.autocontrast(page)
        rows = grid(page)
        pages.append((page, rows))
        # Target about 25 px per staff space. Limit the book's resident size.
        factor = 25/median(r[1] for r in rows) if rows else 2800/max(page.size)
        factor = min(max(factor, .65), 3, 4000/max(page.size), math.sqrt(10_500_000/(page.width*page.height)))
        scaled = page.resize(tuple(round(n*factor) for n in page.size), Image.Resampling.BICUBIC)
        if rows:
            scaled = scaled.point(lambda p: 0 if p < 135 else 255)
        binary.append(scaled)
    if not binary:
        raise ScanError('没有可识别的谱页。')
    binary[0].save(dest, save_all=True, append_images=binary[1:], compression='tiff_lzw')
    return pages


STEPS = {
    'LOAD':'读取谱页', 'BINARY':'提取墨迹', 'SCALE':'测量线距', 'GRID':'定位五线谱',
    'HEADERS':'谱号与调号', 'STEM_SEEDS':'定位符干', 'BEAMS':'读取符杠', 'LEDGERS':'定位加线',
    'HEADS':'识别符头', 'STEMS':'关联符干', 'REDUCTION':'检查音符', 'CUE_BEAMS':'检查小音符',
    'TEXTS':'检查标注', 'MEASURES':'划分小节', 'CHORDS':'识别和弦', 'CURVES':'检测连线',
    'SYMBOLS':'识别记号', 'LINKS':'关联记号', 'RHYTHMS':'分析节奏', 'PAGE':'合并谱行'
}


def command(home, src, out):
    # Run the bundled JVM directly. Closing a launcher process alone can
    # leave its Java child processing private pages after cancellation.
    java = home/'runtime'/'bin'/('java.exe' if os.name=='nt' else 'java')
    if not java.is_file() or not (home/'app'/'audiveris.jar').is_file():
        raise ScanError('没有找到本地 Audiveris 识谱引擎，请按 README 配置后重试。')
    return [str(java), '-Djava.awt.headless=true', '-XX:ActiveProcessorCount=4',
            '-Duser.language=en', '-Duser.country=US', '-Dfile.encoding=UTF-8',
            '-Xmx3G', '--add-exports=java.desktop/sun.awt.image=ALL-UNNAMED',
            '--enable-native-access=ALL-UNNAMED', '-cp', str(home/'app'/'*'),
            'Audiveris', '-batch', '-export', '-output', str(out), '--', str(src)]


def run_engine(home, src, out, count, notify):
    log = out.with_suffix('.log')
    start = time.monotonic()
    seen = set()
    percent, label = 13, '启动本地识谱引擎'
    env = os.environ.copy()
    for key in ('JAVA_TOOL_OPTIONS','_JAVA_OPTIONS','JDK_JAVA_OPTIONS'):
        env.pop(key, None)
    env.update(TEMP=str(src.parent), TMP=str(src.parent))
    with log.open('wb') as output, log.open('rb') as reader:
        proc = subprocess.Popen(command(home,src,out), cwd=src.parent, env=env,
                                stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT,
                                creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        try:
            while True:
                done = proc.poll() is not None
                for raw in reader:
                    text = raw.decode('utf-8','replace')
                    match = re.search(r'\[score(?:#(\d+))?\].*?StepMonitoring.*?\|\s*(\w+)',text)
                    if not match or match[2] not in STEPS:
                        continue
                    page, step = int(match[1] or 1), match[2]
                    if step=='PAGE':
                        seen.add(page)
                    percent = max(percent, 14+int(76*(page-1+list(STEPS).index(step)/len(STEPS))/count))
                    label = f'第 {page} / {count} 页 · {STEPS[step]}'
                elapsed = int(time.monotonic()-start)
                notify(min(percent,90), f'{label} · {elapsed} 秒')
                if done:
                    break
                if elapsed > 120+150*count:
                    raise ScanError('识别时间过长，请尝试单页或较小的图片。')
                time.sleep(.75)
        finally:
            if proc.poll() is None:
                proc.kill()
                proc.wait()
    if proc.returncode or not (out/'score.mxl').is_file():
        if len(list(out.glob('*.mxl'))) > 1:
            raise ScanError('识别到多首独立乐曲，请分曲导入。')
        raise ScanError('未能识别成完整乐谱，请检查五线谱是否清晰、摆正，或逐页重试。')
    if seen and len(seen) != count:
        raise ScanError('有谱页没有识别成功，请逐页检查，避免漏页。')
    return out/'score.mxl'


def musicxml(mxl):
    with ZipFile(mxl) as z:
        names = [n for n in z.namelist() if '/' not in n and n.endswith(('.xml','.musicxml'))]
        if len(names) != 1 or z.getinfo(names[0]).file_size > MAX_XML:
            raise ScanError('识别结果超过练习室大小限制，请分段导入。')
        xml = z.read(names[0])
    if b'<!ENTITY' in xml:
        raise ScanError('结果包含不支持的外部引用。')
    root = ET.fromstring(xml)
    if root.tag != 'score-partwise' or root.find('part/measure/note/pitch') is None:
        raise ScanError('没有找到有音高的音符，请上传清晰的五线谱。')
    # Avoid exporting machine-local paths, personal metadata and layout credits.
    for node in root.findall('identification/source')+root.findall('identification/miscellaneous'):
        root.find('identification').remove(node)
    for child in list(root):
        if child.tag in ('work','movement-title','credit'):
            root.remove(child)
    return root


def finish(root, pages, title, notify):
    from copy import deepcopy
    from omr_repair import review
    title = ''.join(c for c in title[:80] if c.isprintable()).strip() or '本地识谱'
    work = ET.Element('work')
    ET.SubElement(work,'work-title').text = title
    root.insert(0,work)
    # The engine defaults to a vocal patch even on bowed single-staff music.
    # Only switch playback if there is explicit bowing on a treble staff.
    parts = root.findall('part-list/score-part')
    if (len(parts)==1 and parts[0].findtext('part-name')=='Voice'
            and parts[0].findtext('midi-instrument/midi-program')=='54'
            and root.findtext('.//clef/sign')=='G'
            and root.findtext('.//staves','1')=='1'
            and len(root.findall('.//up-bow'))+len(root.findall('.//down-bow'))>=2):
        for key,value in (('part-name','小提琴'),('part-abbreviation','Vln.'),
                          ('score-instrument/instrument-name','Violin'),('midi-instrument/midi-program','41')):
            if (el:=parts[0].find(key)) is not None:
                el.text = value
    # Unusual notation may not support the optional geometry pass. Keep the
    # unmodified recognition available if a layout assumption doesn't hold.
    source = deepcopy(root)
    try:
        warnings = review(root,pages,notify)
    except (ValueError,IndexError,TypeError,ZeroDivisionError,AttributeError):
        root = source
        warnings = ['本谱的排版无法自动复核，已保留初步识别结果，请检查音符、连线和小节。']
    ET.indent(root, space='  ')
    xml = ET.tostring(root, encoding='utf-8', xml_declaration=True)
    if len(xml)>MAX_XML:
        raise ScanError('识别结果超过 8 MB，请分批识别。')
    return dict(xml=xml.decode(), pages=len(pages), warnings=warnings)


def recognize(data, options, notify):
    files = split_input(data,options)
    title = options.get('title','')
    if not isinstance(title, str):
        raise ScanError('谱名无效。')
    home = Path(os.environ.get('TINGPU_AUDIVERIS_HOME', DEFAULT_HOME)).resolve()
    notify(0,'正在读取谱页')
    with TemporaryDirectory(prefix='tingpu-scan-') as tmp:
        src = Path(tmp)/'score.tif'
        pages = prepare(files,src,notify)
        path = run_engine(home,src,Path(tmp)/'output',len(pages),notify)
        notify(91,'复核小节与音符')
        return finish(musicxml(path),pages,title,notify)
