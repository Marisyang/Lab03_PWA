package com.example.qisi_flutter

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.pm.PackageManager
import android.os.Build
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    private val requestCode = 42
    private var permissionResult: MethodChannel.Result? = null

    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "qisi/native")
            .setMethodCallHandler { call, result ->
                if (call.method != "reminder") {
                    result.notImplemented()
                } else if (Build.VERSION.SDK_INT >= 33 &&
                    checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                    if (permissionResult != null) {
                        result.error("busy", "正在等待通知权限", null)
                    } else {
                        permissionResult = result
                        requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), requestCode)
                    }
                } else {
                    showReminder()
                    result.success(null)
                }
            }
    }

    @Deprecated("Android callback")
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        if (requestCode != this.requestCode) return
        val result = permissionResult ?: return
        permissionResult = null
        if (grantResults.firstOrNull() == PackageManager.PERMISSION_GRANTED) {
            showReminder()
            result.success(null)
        } else {
            result.error("permission_denied", "通知权限未授予", null)
        }
    }

    private fun showReminder() {
        val manager = getSystemService(NotificationManager::class.java)
        val id = "learning_reminders"
        if (Build.VERSION.SDK_INT >= 26) {
            manager.createNotificationChannel(NotificationChannel(id, "学习提醒", NotificationManager.IMPORTANCE_DEFAULT))
        }
        val builder = if (Build.VERSION.SDK_INT >= 26) android.app.Notification.Builder(this, id)
            else @Suppress("DEPRECATION") android.app.Notification.Builder(this)
        manager.notify(1001, builder.setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle("启思学习提醒").setContentText("打开启思，完成今天的练习。")
            .setAutoCancel(true).build())
    }
}
