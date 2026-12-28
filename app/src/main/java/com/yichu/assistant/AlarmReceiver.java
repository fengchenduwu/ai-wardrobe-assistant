package com.yichu.assistant;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

public class AlarmReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        NotificationManager nm = (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = new NotificationChannel(
                        "daily_outfit", "每日穿搭提醒", NotificationManager.IMPORTANCE_DEFAULT);
                channel.setDescription("每天早上提醒查看今日穿搭");
                nm.createNotificationChannel(channel);
            }
            Intent open = new Intent(context, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent pi = PendingIntent.getActivity(context, 7002, open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder builder = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(context, "daily_outfit")
                    : new Notification.Builder(context);
            Notification notification = builder
                    .setSmallIcon(R.drawable.ic_stat)
                    .setContentTitle("衣橱助理")
                    .setContentText("今天穿什么？打开看看按天气为你挑好的一套")
                    .setContentIntent(pi)
                    .setAutoCancel(true)
                    .build();
            try {
                nm.notify(7003, notification);
            } catch (SecurityException ignored) {
                // 未授予通知权限时静默跳过，界面里有说明
            }
        }
        // 安排明天同一时间
        NotifyScheduler.schedule(context);
    }
}
