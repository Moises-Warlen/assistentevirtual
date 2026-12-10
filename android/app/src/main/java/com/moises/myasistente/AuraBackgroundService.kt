package com.moises.myasistente

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

class AuraBackgroundService : Service() {
    companion object {
        const val ACTION_TOGGLE_WAKE = "com.moises.myasistente.TOGGLE_WAKE"
        const val ACTION_UPDATE_NAME = "com.moises.myasistente.UPDATE_NAME"
        const val ACTION_PAUSE_WAKE = "com.moises.myasistente.PAUSE_WAKE"
        const val ACTION_RESUME_WAKE = "com.moises.myasistente.RESUME_WAKE"
        const val EXTRA_COMANDO_VOZ = "extra_comando_voz"
    }

    private var scheduler: ScheduledExecutorService? = null
    private val alarmesAgendados = mutableSetOf<String>()

    override fun onCreate() {
        super.onCreate()
        iniciarNotificacaoPersistente()
        scheduler = Executors.newSingleThreadScheduledExecutor().apply {
            scheduleAtFixedRate({ sincronizarAlarmes() }, 2, 30, TimeUnit.SECONDS)
        }
        Executors.newSingleThreadExecutor().execute { sincronizarSmsRecentes() }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_UPDATE_NAME || intent?.action == ACTION_TOGGLE_WAKE) {
            iniciarNotificacaoPersistente()
        }
        return START_STICKY
    }

    override fun onDestroy() {
        scheduler?.shutdownNow()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun iniciarNotificacaoPersistente() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channelId = "aura_segundo_plano"
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val ch = NotificationChannel(
                channelId,
                "Aura em Segundo Plano",
                NotificationManager.IMPORTANCE_LOW
            )
            nm.createNotificationChannel(ch)
        }

        val abrirPi = PendingIntent.getActivity(
            this,
            100,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val falarIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_COMANDO_VOZ, "")
        }
        val falarPi = PendingIntent.getActivity(
            this,
            101,
            falarIntent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val nome = ConfigHelper.obterNomeAssistente(this)
        val notif = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("$nome ativa em segundo plano")
            .setContentText("Toque para conversar • Alarmes, SMS e WhatsApp ativos")
            .setOngoing(true)
            .setContentIntent(abrirPi)
            .addAction(android.R.drawable.ic_btn_speak_now, "Falar agora", falarPi)
            .build()

        startForeground(1001, notif)
    }

    private fun sincronizarAlarmes() {
        val resp = HttpHelper.get(this, "/api/alarmes-pendentes") ?: return
        try {
            val json = JSONObject(resp)
            val arr = json.optJSONArray("alarmes") ?: return
            val am = getSystemService(Context.ALARM_SERVICE) as AlarmManager

            for (i in 0 until arr.length()) {
                val item = arr.getJSONObject(i)
                val id = item.optString("id")
                val alvoMs = item.optLong("alvoMs", 0L)
                val chave = "$id@$alvoMs"
                if (id.isBlank() || alvoMs <= 0L || alarmesAgendados.contains(chave)) continue

                val intent = Intent(this, AlarmReceiver::class.java).apply {
                    putExtra("id", id)
                    putExtra("titulo", item.optString("titulo", "Lembrete"))
                    putExtra("obs", item.optString("observacao", ""))
                }
                val pi = PendingIntent.getBroadcast(
                    this,
                    id.hashCode(),
                    intent,
                    PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                )

                val disparaEm = maxOf(alvoMs, System.currentTimeMillis() + 1000L)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && !am.canScheduleExactAlarms()) {
                    am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, disparaEm, pi)
                } else {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, disparaEm, pi)
                }
                alarmesAgendados.add(chave)
            }
        } catch (_: Exception) {
        }
    }

    private fun sincronizarSmsRecentes() {
        val granted = ContextCompat.checkSelfPermission(this, Manifest.permission.READ_SMS) == PackageManager.PERMISSION_GRANTED
        if (!granted) return

        try {
            val cursor = contentResolver.query(
                android.net.Uri.parse("content://sms/inbox"),
                arrayOf("address", "body", "date"),
                null,
                null,
                "date DESC"
            ) ?: return

            cursor.use { c ->
                val idxAddr = c.getColumnIndex("address")
                val idxBody = c.getColumnIndex("body")
                var count = 0
                while (c.moveToNext() && count < 5) {
                    val addr = if (idxAddr >= 0) c.getString(idxAddr) ?: "SMS" else "SMS"
                    val body = if (idxBody >= 0) c.getString(idxBody) ?: "" else ""
                    if (body.isNotBlank()) {
                        HttpHelper.postJson(
                            applicationContext,
                            "/api/sms-android",
                            JSONObject().apply {
                                put("remetente", addr)
                                put("texto", body)
                            }
                        )
                        count++
                    }
                }
            }
        } catch (_: Exception) {
        }
    }
}
