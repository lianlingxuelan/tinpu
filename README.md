# tinpu · 听谱 0.6

Windows 本地扒谱工作台。可提取歌曲的演唱旋律并转成小提琴谱，也可从混音中跟踪原有小提琴。支持分轨试听、逐音编辑、参考谱对照，以及 MusicXML 和 MIDI 导出。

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
./build.ps1
~~~

打包使用 Windows .NET Framework 编译器。构建会重建 dist/v0.6/TingPu，双击其中的 TingPuLauncher.exe 启动。学习资料、个人录音、试听工程及构建缓存不进入仓库。更多操作见 [使用说明](README.txt)。
