package com.moises.myasistente

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony
import org.json.JSONObject
import java.util.concurrent.Executors

class SmsReceiver : BroadcastReceiver() {
    companion object {
        private val executor = Executors.newSingleThreadExecutor()
    }

    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isNullOrEmpty()) return

        val porRemetente = linkedMapOf<String, StringBuilder>()
        for (msg in messages) {
            val from = msg.displayOriginatingAddress ?: "SMS"
            val body = msg.messageBody ?: ""
            porRemetente.getOrPut(from) { StringBuilder() }.append(body)
        }

        val appCtx = context.applicationContext
        executor.execute {
            for ((remetente, sb) in porRemetente) {
                val json = JSONObject().apply {
                    put("remetente", remetente)
                    put("texto", sb.toString())
                }
                HttpHelper.postJson(appCtx, "/api/sms-android", json)
            }
        }
    }
}
