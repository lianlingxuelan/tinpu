# tinpu · 听谱 0.7

Windows 本地扒谱工作台。可提取歌曲的演唱旋律并转成小提琴谱，也可从混音中跟踪原有小提琴。支持分轨试听、逐音编辑、参考谱对照，以及 MusicXML 和 MIDI 导出。

## 练习室

启动后点「练习室」，可以跟着内置的两页 D 大调练习打拍。打开本地 MusicXML、XML、MXL 文件或直接使用工作台当前声部。支持翻页、缩放、节拍器和麦克风音量测试。麦克风需要主动授权。页面不录音、不上传声音，离开时释放输入。

电脑与手机使用同一份前端代码。当前完整工作台只监听本机地址，手机可单独访问练习页。独立练习页可离线使用，不含工作台和个人资料。功能范围见 [项目说明](PROJECT.md)，实测与下一步见 [路线图](ROADMAP.md)。

## 手机练习页与调音器

1. 用 PowerShell 7 执行 `./build-practice.ps1`，再执行 `npm.cmd install --prefix build-tools/p07/lan --ignore-scripts qrcode@1.5.4`。仅首次安装需要获取二维码依赖。
2. 在可信家庭网络中执行 `node practice-lan.cjs --open`。只绑定选中的私网 IPv4 和端口 54216。多网卡时用环境变量 `TINGPU_LAN_IP` 指定本机地址。手机连同一网络并扫码。每次启动更换随机地址，请勿转发二维码。
3. 执行 `node practice-lan.cjs --stop` 可结束本机分享。只提供练习页，无上传、学习库、桌面控制或其他工作台接口。普通 HTTP 无传输加密，仅用于可信网络的读谱、节拍测试。若已有手机信任且匹配地址的证书，可在启动前设置 `TINGPU_CERT` 与 `TINGPU_KEY` 文件路径。不要提交证书私钥。
4. 在电脑本机或可信 HTTPS 页面，点「开始调音」并授权。选择自动匹配或固定 G3、D4、A4、E5。绿色区为目标上下 5 音分。跟练使用固定四拍空弦练习，横线表示休止，暂停后从本小节重拉。评分按一拍内的稳定音高判断，无法识别连拉同音时是否换弓。建议使用耳机。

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
./build.ps1
~~~

浏览器测试需要可解析的 `playwright-core` 以及 Chrome，或用 `CHROME_EXE` 指定 Edge、Chrome 的路径。练习室测试默认使用内存中的网页，也可给 `tests/practice-ui.cjs` 传入本机听谱 URL 和可选的测试工程路径。

完整打包使用 PyInstaller 与 Windows .NET Framework 编译器。构建会重建 `dist/v0.7/TingPu`，双击其中的 `TingPuLauncher.exe` 启动。学习库保存在程序包之外，0.7 沿用 0.6 的记录。学习资料、个人录音、试听工程及构建缓存不进入仓库。更多操作见 [使用说明](README.txt)。

PowerShell 7 与 Node.js 环境下还可选择以下构建方式。首次运行会通过 npm 获取指定版本的 esbuild。

- `./build-practice.ps1` 生成 `dist/v0.7/听谱练习室.html`。浏览器可直接打开，部分手机的文件预览器无法运行脚本。
- `./build.ps1 -Reuse06` 适用于已在本地保有 `dist/v0.6/TingPu` 的开发者。复用旧引擎，重新构建启动器和前端。兼容包不会包含后端源码更新。使用 `-WebOnly` 只刷新已有包的网页。
