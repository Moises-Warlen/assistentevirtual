package com.moises.myasistente

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.util.concurrent.Executors

class AuraNotificationListener : NotificationListenerService() {
    private val executor = Executors.newSingleThreadExecutor()

    private val appsNomes = mapOf(
        "com.whatsapp" to "WhatsApp",
        "com.whatsapp.w4b" to "WhatsApp Business",
        "org.telegram.messenger" to "Telegram",
        "com.instagram.android" to "Instagram",
        "com.google.android.apps.messaging" to "SMS",
        "com.android.mms" to "SMS",
        "com.google.android.gm" to "Gmail",
        "com.microsoft.office.outlook" to "Outlook",
        "com.google.android.calendar" to "Agenda",
        "com.nu.production" to "Nubank",
        "br.com.intermedium" to "Banco Inter",
        "com.mercadopago.wallet" to "Mercado Pago",
        "br.com.brainweb.ifood" to "iFood",
        "com.ubercab" to "Uber"
    )

    override fun onListenerConnected() {
        super.onListenerConnected()
        try {
            activeNotifications?.forEach { sbn -> processarNotificacao(sbn) }
        } catch (_: Exception) {
        }
    }

    override fun onNotificationPosted(sbn: StatusBarNotification) {
        processarNotificacao(sbn)
    }

    private fun processarNotificacao(sbn: StatusBarNotification) {
        val pkg = sbn.packageName ?: return
        if (pkg == packageName) return
        val appLabel = appsNomes[pkg] ?: return

        val extras = sbn.notification?.extras ?: return
        val titulo = (extras.getCharSequence(Notification.EXTRA_CONVERSATION_TITLE)
            ?: extras.getCharSequence(Notification.EXTRA_TITLE))?.toString()?.trim() ?: ""

        val linhas = extras.getCharSequenceArray(Notification.EXTRA_TEXT_LINES)
            ?.mapNotNull { it?.toString()?.trim() }
            ?.filter { it.isNotBlank() }
            ?: emptyList()

        val textoUnico = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT)
            ?: extras.getCharSequence(Notification.EXTRA_TEXT))?.toString()?.trim() ?: ""

        val textoFinal = if (linhas.isNotEmpty()) linhas.takeLast(4).joinToString(" | ") else textoUnico
        if (titulo.isBlank() && textoFinal.isBlank()) return
        if (textoFinal.matches(Regex("^\\d+\\s+novas?\\s+mensagens?.*$", RegexOption.IGNORE_CASE))) return

        val ctx = applicationContext
        executor.execute {
            val json = JSONObject().apply {
                put("app", appLabel)
                put("titulo", titulo)
                put("texto", textoFinal)
            }
            HttpHelper.postJson(ctx, "/api/notificacao-android", json)
        }
    }
}
