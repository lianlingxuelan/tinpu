# tinpu · 听谱 0.7

Windows 本地扒谱工作台和[手机练习室](https://lianlingxuelan.github.io/tinpu/)。支持分轨试听、逐音编辑、参考谱对照，以及 MusicXML 和 MIDI 导出。

## 导入前选择目标

- **全部声部**。对人声、鼓、贝斯、钢琴、吉他和其他乐器进行分离，另用专用模型提取小提琴。在声部菜单中切换总谱与单份分谱，当前选择用于打印、导出和练习。弱信号可能被跳过。每组估计主线，钢琴和吉他可另估计一条副线，打击轨只标起音。其他弦乐、管乐等可能混在同一组，齐奏和混响容易串音。旧的「合奏草稿」根据和弦自动配写，仍可在其他模式下使用。
- **小提琴**。选「提取原曲小提琴」追踪录音里的琴声，或选「人声转小提琴」跟着主唱拉奏。后一种会把低于小提琴音域的乐句移高八度。建议试听对应分轨，先核对节拍、旋律和音区，再打印。

## 练习室

### 图片与 PDF 识谱（源码版）

在电脑的练习室点「图片 / PDF 识谱」，加入多张 JPG、PNG 或一份 PDF，检查顺序后点「开始识谱」。也可从「打开乐谱」选图。单次最多 12 页、合计 32 MB，单张图片不超过 2400 万像素。识别完成后可以在同一页面跟练，或保存 MusicXML 后在手机上打开。建议先展开「识别提示」核对休止、延音和时值。图片可并排对照，PDF 请在阅读器里对照。

本机调用独立的 [Audiveris 5.11.0](https://github.com/Audiveris/audiveris/releases/tag/5.11.0) 进程，不传输到云端。原图和生成的乐谱不会被加入学习库，临时工作目录在任务结束时清理。优先使用平整的印刷五线谱，尽量保留整页、调号和拍号，按曲分批导入。对清晰的单行高音谱额外复核符头、连线和小节。双音在跟练时只跟一条线。手写、倾斜、反光、跨页重复、复杂多声部和指法弓法需要人工核对。简谱暂不支持。

**在这台电脑上运行**（PowerShell，仓库根目录）

~~~powershell
& .\build-tools\omr\venv\Scripts\python.exe .\tingpu.py --practice
~~~

**其他 Windows x64 电脑的准备步骤**

1. 按下方「开发运行」安装基础依赖，另执行 `python -m pip install -r requirements-scan.txt`。也可在独立虚拟环境里安装两份依赖。
2. 安装或解压上面链接中的 Windows Console 版 Audiveris，设置环境变量 `TINGPU_AUDIVERIS_HOME` 为其中含有 `app/audiveris.jar` 和 `runtime/bin/java.exe` 的目录。默认查找 `build-tools/omr/portable/Audiveris`。引擎及其 Java 运行时不随源码分发。
3. 在相同 Python 环境执行 `python tingpu.py --practice`。如没有自动打开浏览器，请用终端输出的本机地址进入「练习室」。

### 本地读谱

启动后点「练习室」，可以跟着内置的两页 D 大调练习打拍，也可打开乐谱或使用工作台当前声部。支持翻页、缩放、节拍器、小提琴调音和逐音跟练。麦克风需要主动授权。页面不保存或上传声音，离开时释放输入。

电脑与手机使用同一份前端代码。当前完整工作台只监听本机地址，手机可单独访问练习页。独立练习页可离线使用，不含工作台和个人资料。功能范围见 [项目说明](PROJECT.md)，实测与下一步见 [路线图](ROADMAP.md)。

## 手机练习页与调音器

1. 用 iPhone 的 Safari 或安卓的 Chrome 打开 [HTTPS 练习室](https://lianlingxuelan.github.io/tinpu/)。手机无需与电脑在同一个网络。只公开练习页及内置练习，音乐文件和声音在本机处理。
2. 要跟练时，先点「打开乐谱」，从手机选择 MusicXML、XML 或 MXL 文件（限 8 MB）。手机静态页不运行识谱引擎，图片和 PDF 需先在电脑源码版转成 MusicXML。只调音可跳过这一步。
3. 点「调音与跟练」→「开始调音」，按提示允许麦克风。选择自动匹配或固定 G3、D4、A4、E5。绿色区为目标上下 5 音分。如曾拒绝，在浏览器网站设置及系统麦克风设置里允许访问，再重新点按。
4. 在「当前乐谱」下选声部、起止小节和速度，点「开始跟练」。建议戴耳机，先试 4–8 小节。按谱面顺序和固定速度跟随高亮，暂停后从当小节继续。重叠音只练一条线，不展开反复，不判断弓法。跟练结束后可查看命中、漏音、休止和复习小节。切到后台会释放麦克风。

## 构建与可选局域网分享

1. 用 PowerShell 7 执行 `./build-practice.ps1`，再执行 `npm.cmd install --prefix build-tools/p07/lan --ignore-scripts qrcode@1.5.4`。仅首次安装需要获取二维码依赖。
2. 在可信家庭网络中执行 `node practice-lan.cjs --open`。只绑定选中的私网 IPv4 和端口 54216。多网卡时用环境变量 `TINGPU_LAN_IP` 指定本机地址。手机连同一网络并扫码。每次启动更换随机地址，请勿转发二维码。
3. 执行 `node practice-lan.cjs --stop` 可结束本机分享。只提供练习页，无上传、学习库、桌面控制或其他工作台接口。普通 HTTP 无传输加密，仅用于可信网络的读谱、节拍测试。若已有手机信任且匹配地址的证书，可在启动前设置 `TINGPU_CERT` 与 `TINGPU_KEY` 文件路径。不要提交证书私钥。
4. 只需二维码时，执行 `node practice-lan.cjs --online --open`，直接显示 GitHub Pages 练习页的地址，不启动局域网服务。发布目录只放单文件练习页（改名为 `index.html`）、Verovio 的许可文件和 `.nojekyll`。

## 开发运行

在 Windows x64、Python 3.12 环境下，从仓库根目录执行下面的命令。

~~~powershell
python -m pip install -r requirements.txt
python tingpu.py
~~~

启动后浏览器会打开本机地址。可先使用示例音频测试主旋律识别。固定节拍和混音分离会产生误差，请对照原音复核。

## 可选分轨模型

仓库包含基础音高识别和重点回听模型。两个大型分轨模型仅保留在本地，使用对应功能前请将已有权重放在 models 目录下。版本、校验值和许可说明见下表。

| 功能 | 文件 | 说明 |
|---|---|---|
| 人声转小提琴、六轨分离 | htdemucs_6s.onnx | [Demucs](models/NOTICE.demucs.txt) |
| 原曲小提琴提取 | violin.onnx | [专用转换版本](models/NOTICE.violin.txt) |

## 测试和打包

~~~powershell
python -m unittest discover -s tests
node tests/phrase.mjs
node --test tests/metronome.mjs tests/test-study-music.mjs
node tests/violin.mjs
node tests/practice-score.cjs
node tests/practice-ui.cjs
node tests/score-import.cjs
node tests/follow.cjs
node tests/scan-ui.cjs
node tests/ensemble.cjs
./build-practice.ps1
node tests/violin-ui.cjs
./build.ps1
~~~

浏览器测试需要可解析的 `playwright-core` 以及 Chrome，或用 `CHROME_EXE` 指定 Edge、Chrome 的路径。练习室测试默认使用内存中的网页，也可给 `tests/practice-ui.cjs` 传入本机听谱 URL 和可选的测试工程路径。

完整打包使用 PyInstaller 与 Windows .NET Framework 编译器。构建会重建 `dist/v0.7/TingPu`，双击其中的 `TingPuLauncher.exe` 启动。学习库保存在程序包之外，0.7 沿用 0.6 的记录。学习资料、个人录音、试听工程及构建缓存不进入仓库。更多操作见 [使用说明](README.txt)。

PowerShell 7 与 Node.js 环境下还可选择以下构建方式。首次运行会通过 npm 获取指定版本的 esbuild。

- `./build-practice.ps1` 生成 `dist/v0.7/听谱练习室.html`。浏览器可直接打开，部分手机的文件预览器无法运行脚本。
- `./build.ps1 -Reuse06` 适用于已在本地保有 `dist/v0.6/TingPu` 的开发者。复用旧引擎，重新构建启动器和前端。兼容包不会包含后端源码更新。使用 `-WebOnly` 只刷新已有包的网页。
