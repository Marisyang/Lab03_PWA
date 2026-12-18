# 启思 Flutter 安卓客户端

实验三 PWA 后端的 Flutter 客户端。题目、作答和事件分别使用原项目的 `/api/quiz`、`/api/answer` 和 `/api/report/{learner}`。先联网加载题目，断网作答写入设备本地，恢复网络后通过页面恢复或定时检查串行同步。服务端依据同一 `client_id` 去重。

完成 Flutter 和 Android SDK 配置后，在本目录执行 `flutter pub get`、`flutter test`、`flutter run --dart-define=API_BASE=http://10.0.2.2:8037`。Android 模拟器用 `10.0.2.2` 访问电脑上的服务；真机需后端监听可访问的地址并使用对应地址。后台需先在项目根目录运行 `python server.py --port 8037`。本机调试应避免将服务暴露到公共网络。

`flutter build apk --debug --dart-define=API_BASE=http://10.0.2.2:8037` 可构建调试 APK。通知功能通过 Android 原生通知渠道实现，Android 13 及以上需要用户授予通知权限。当前不包含联网后自动发现网络的插件，应用前台每 15 秒或回到前台时检查队列，也可手动点击同步。
