# -*- mode: python ; coding: utf-8 -*-
from pathlib import Path
from PyInstaller.utils.hooks import collect_dynamic_libs

root = Path(SPECPATH)
resources = [(str(root/'models'/'review-v2.npz'), 'models'),
             (str(root/'web'), 'web'),
             (str(root/'models'/'*.onnx'), 'models'),
             (str(root/'models'/'*.txt'), 'models')]
unused = [
    'torch', 'torchvision', 'torchaudio', 'tensorflow', 'keras', 'jax',
    'jaxlib', 'cupy', 'cupyx', 'dask', 'IPython', 'jupyter', 'notebook',
    'matplotlib', 'PIL', 'cv2', 'sklearn', 'skimage', 'pandas', 'numba',
    'numexpr', 'sympy', 'pytest', 'Cython', 'tkinter', 'PyQt5', 'PyQt6',
    'PySide2', 'PySide6', 'wx', 'onnx', 'onnxruntime.tools',
    'onnxruntime.transformers', 'onnxruntime.quantization', 'scipy.datasets',
    'sphinx', 'setuptools', 'pip',
    'xarray', 'pyarrow', 'triton', 'transformers', 'soundfile',
]
a = Analysis(
    [str(root/'tingpu.py')],
    pathex=[str(root)],
    binaries=collect_dynamic_libs('onnxruntime'),
    datas=resources,
    hiddenimports=['onnxruntime.capi.onnxruntime_pybind11_state'],
    hookspath=[], hooksconfig={}, runtime_hooks=[], excludes=unused,
    noarchive=False,
)
pyz = PYZ(a.pure)
exe = EXE(
    pyz, a.scripts, [], exclude_binaries=True,
    name='TingPu', icon=str(root/'app.ico'),
    debug=False, strip=False, upx=False, console=False,
    disable_windowed_traceback=False,
)
coll = COLLECT(
    exe, a.binaries, a.datas, strip=False, upx=False, name='TingPu',
)
