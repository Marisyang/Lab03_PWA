# 实验三 APP / PWA：安装、离线与同步

本项目是按实验指南重写的本地原型。包含三级数练习、可安装的 PWA、离线队列和 SQLite 答题事件记录。

`flutter_app/` 为 Flutter 安卓客户端，复用同一后端。已在 Android 15 模拟器测试离线入队、恢复同步、重复请求去重和原生学习提醒。调试 APK 的测试地址为 `http://10.0.2.2:8037`，在根目录运行 `python server.py --port 8037` 即可为模拟器提供服务。详细构建步骤见 `flutter_app/README.md`。

## 运行

安装 Python 3.9+。源码包附有前端构建产物，Windows 双击 `start_lab3.bat` 或在项目目录执行 `python server.py`。待服务启动后打开 [实验网页](http://127.0.0.1:8033/app/)。保持启动窗口打开。默认只监听本机环回地址。

需要修改前端时，使用 Node.js 18+。`npm run build` 默认生成 v7，`npm run build -- 6` 生成用于升级对照的 v6。无需安装前端依赖。源码在 `frontend-src/`，构建文件在 `frontend/`。

## 验证

- `npm test` 运行五项队列测试。
- 浏览器开启开发者工具，在 Network 选 **Offline**。在线读到练习后断网提交，待同步计数应增加。恢复联网，检查同步提示、待同步数量与服务器有效作答次数。
- `npm run e2e` 使用 Playwright 与本机 Edge 自动测试。需已安装 Playwright，或通过 `PLAYWRIGHT_PATH` 指向其 `index.mjs`，同时保持本地服务运行。可用 `BROWSER_PATH` 指定浏览器，`LAB_URL` 指定服务，`LAB_RESULTS` 指定证据目录。
- 自动化测试会写入测试账号并切换 v6、v7。建议启动 `python server.py --db runtime/e2e.sqlite3` 使用独立试验库。

同一 `client_id` 的重复提交复用首次判分结果。队列保留 404 等失败项及原因。408、429、5xx 和网络异常可以再次同步。学习接口不缓存，断网刷新仍显示壳，但需要联网重新获取题目。

选做体验优化：失败项支持在页面查看原因、手动重试或丢弃。重试时仍使用原 client_id；若问题未修复，服务端继续返回错误并保留失败项。丢弃只移除本机失败记录。
