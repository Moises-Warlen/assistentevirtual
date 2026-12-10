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
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONArray
import org.json.JSONObject
import org.vosk.Model
import org.vosk.Recognizer
import org.vosk.android.RecognitionListener
import org.vosk.android.SpeechService
import org.vosk.android.StorageService
import java.text.Normalizer
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledExecutorService
import java.util.concurrent.TimeUnit

class AuraBackgroundService : Service(), RecognitionListener {
    companion object {
        const val ACTION_TOGGLE_WAKE = "com.moises.myasistente.TOGGLE_WAKE"
        const val ACTION_UPDATE_NAME = "com.moises.myasistente.UPDATE_NAME"
        const val ACTION_PAUSE_WAKE = "com.moises.myasistente.PAUSE_WAKE"
        const val ACTION_RESUME_WAKE = "com.moises.myasistente.RESUME_WAKE"
        const val EXTRA_COMANDO_VOZ = "extra_comando_voz"
        @Volatile var pausadoParaApp = false
        @Volatile var instance: AuraBackgroundService? = null

        fun pausarEscutaSincrono() {
            pausadoParaApp = true
            instance?.pararEscutaVosk(cancelarRapido = true)
        }
    }

    private var scheduler: ScheduledExecutorService? = null
    private val alarmesAgendados = mutableSetOf<String>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var voskModel: Model? = null
    private var speechService: SpeechService? = null
    private var carregandoModelo = false
    private var ultimoWakeMs = 0L
    private var partialWakeLock: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
        iniciarNotificacaoPersistente()
        scheduler = Executors.newSingleThreadScheduledExecutor().apply {
            scheduleAtFixedRate({ sincronizarAlarmes() }, 2, 30, TimeUnit.SECONDS)
        }
        Executors.newSingleThreadExecutor().execute { sincronizarSmsRecentes() }
        atualizarEscutaVosk()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PAUSE_WAKE -> {
                pausadoParaApp = true
                pararEscutaVosk()
            }
            ACTION_RESUME_WAKE -> {
                pausadoParaApp = false
                atualizarEscutaVosk()
            }
            ACTION_UPDATE_NAME, ACTION_TOGGLE_WAKE -> {
                iniciarNotificacaoPersistente()
                pararEscutaVosk()
                atualizarEscutaVosk()
            }
            else -> {
                if (!pausadoParaApp && speechService == null && ConfigHelper.isWakeWordAtivo(this)) {
                    atualizarEscutaVosk()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        if (instance === this) instance = null
        scheduler?.shutdownNow()
        pararEscutaVosk(cancelarRapido = true)
        try {
            voskModel?.close()
        } catch (_: Exception) {
        }
        voskModel = null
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
        val wakeAtivo = ConfigHelper.isWakeWordAtivo(this)
        val notif = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("$nome ativa em segundo plano")
            .setContentText(
                if (wakeAtivo) "Ouvindo '$nome' no silêncio • Alarmes, SMS e WhatsApp"
                else "Alarmes, SMS e WhatsApp ativos • Toque para falar"
            )
            .setOngoing(true)
            .setContentIntent(abrirPi)
            .addAction(android.R.drawable.ic_btn_speak_now, "Falar agora", falarPi)
            .build()

        startForeground(1001, notif)
    }

    private fun garantirPartialWakeLock() {
        try {
            if (partialWakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            partialWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Aura:EscutaVosk24h").apply {
                setReferenceCounted(false)
                acquire()
            }
        } catch (_: Exception) {
        }
    }

    private fun liberarPartialWakeLock() {
        try {
            if (partialWakeLock?.isHeld == true) {
                partialWakeLock?.release()
            }
        } catch (_: Exception) {
        }
        partialWakeLock = null
    }

    private fun pararEscutaVosk(cancelarRapido: Boolean = false) {
        val svc = speechService
        speechService = null
        try {
            if (svc != null) {
                if (cancelarRapido) svc.cancel() else svc.stop()
                svc.shutdown()
            }
        } catch (_: Exception) {
        }
        liberarPartialWakeLock()
    }

    private fun atualizarEscutaVosk() {
        iniciarNotificacaoPersistente()
        val permAudio = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!permAudio || pausadoParaApp || !ConfigHelper.isWakeWordAtivo(this)) {
            pararEscutaVosk()
            return
        }

        garantirPartialWakeLock()
        if (speechService != null) return

        val modeloAtual = voskModel
        if (modeloAtual != null) {
            iniciarSpeechServiceComModelo(modeloAtual)
            return
        }

        if (carregandoModelo) return
        carregandoModelo = true
        StorageService.unpack(
            this,
            "model-pt",
            "model",
            { model ->
                carregandoModelo = false
                voskModel = model
                if (!pausadoParaApp && ConfigHelper.isWakeWordAtivo(this)) {
                    iniciarSpeechServiceComModelo(model)
                }
            },
            { _ ->
                carregandoModelo = false
            }
        )
    }

    private fun normalizarPalavra(s: String): String {
        return Normalizer.normalize(s, Normalizer.Form.NFD)
            .replace(Regex("[\\u0300-\\u036f]"), "")
            .lowercase()
            .replace(Regex("[^a-z0-9\\s]"), " ")
            .replace(Regex("\\s+"), " ")
            .trim()
    }

    private fun montarGramaticaJson(incluirNomeCustom: Boolean): String {
        val frases = linkedSetOf(
            "aura",
            "aurea",
            "laura",
            "assistente",
            "oi aura",
            "ei aura",
            "ola aura",
            "oi aurea",
            "ei aurea",
            "ola aurea"
        )
        if (incluirNomeCustom) {
            val nomeCustom = normalizarPalavra(ConfigHelper.obterNomeAssistente(this))
            if (nomeCustom.isNotBlank() && nomeCustom != "aura") {
                frases.add(nomeCustom)
                frases.add("oi $nomeCustom")
                frases.add("ei $nomeCustom")
                frases.add("ola $nomeCustom")
            }
        }
        frases.add("[unk]")
        return JSONArray(frases.toList()).toString()
    }

    private fun iniciarSpeechServiceComModelo(model: Model) {
        if (speechService != null || pausadoParaApp || !ConfigHelper.isWakeWordAtivo(this)) return
        try {
            val rec = try {
                Recognizer(model, 16000.0f, montarGramaticaJson(incluirNomeCustom = true))
            } catch (_: Exception) {
                Recognizer(model, 16000.0f, montarGramaticaJson(incluirNomeCustom = false))
            }
            val svc = SpeechService(rec, 16000.0f)
            speechService = svc
            svc.startListening(this)
        } catch (_: Exception) {
            speechService = null
        }
    }

    override fun onPartialResult(hypothesis: String?) {
        verificarTextoVosk(hypothesis, "partial")
    }

    override fun onResult(hypothesis: String?) {
        verificarTextoVosk(hypothesis, "text")
    }

    override fun onFinalResult(hypothesis: String?) {
        verificarTextoVosk(hypothesis, "text")
    }

    override fun onError(exception: Exception?) {
        pararEscutaVosk()
        if (!pausadoParaApp && ConfigHelper.isWakeWordAtivo(this)) {
            mainHandler.postDelayed({ atualizarEscutaVosk() }, 2500L)
        }
    }

    override fun onTimeout() {
        pararEscutaVosk()
        if (!pausadoParaApp && ConfigHelper.isWakeWordAtivo(this)) {
            mainHandler.postDelayed({ atualizarEscutaVosk() }, 300L)
        }
    }

    private fun verificarTextoVosk(jsonRaw: String?, campo: String) {
        if (jsonRaw.isNullOrBlank() || pausadoParaApp) return
        val agora = System.currentTimeMillis()
        if (agora - ultimoWakeMs < 4500L) return

        val texto = try {
            normalizarPalavra(JSONObject(jsonRaw).optString(campo, ""))
        } catch (_: Exception) {
            ""
        }
        if (texto.isBlank() || texto == "[unk]") return

        val nomeCustom = normalizarPalavra(ConfigHelper.obterNomeAssistente(this))
        val alvos = mutableListOf("aura", "aurea", "laura", "assistente")
        if (nomeCustom.isNotBlank() && !alvos.contains(nomeCustom)) {
            alvos.add(nomeCustom)
        }

        val detectou = alvos.any { alvo ->
            Regex("(?:^|\\b)${Regex.escape(alvo)}(?:\\b|$)").containsMatchIn(texto)
        }
        if (!detectou) return

        ultimoWakeMs = agora
        pausadoParaApp = true
        pararEscutaVosk(cancelarRapido = true)
        acordarTelaEEntregarComando("")
    }

    private fun acordarTelaEEntregarComando(comando: String) {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            val wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "Aura:WakeWord"
            )
            wl.acquire(8000L)
        } catch (_: Exception) {
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_COMANDO_VOZ, comando)
        }

        try {
            val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            val chId = "aura_despertar_voz"
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val ch = NotificationChannel(chId, "Despertar por Voz", NotificationManager.IMPORTANCE_HIGH).apply {
                    setSound(null, null)
                }
                nm.createNotificationChannel(ch)
            }
            val fullPi = PendingIntent.getActivity(
                this,
                1002,
                openIntent,
                PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
            )
            val nome = ConfigHelper.obterNomeAssistente(this)
            val notif = NotificationCompat.Builder(this, chId)
                .setSmallIcon(android.R.drawable.ic_btn_speak_now)
                .setContentTitle("$nome ouvindo...")
                .setContentText("Pode falar agora")
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setAutoCancel(true)
                .setTimeoutAfter(4000L)
                .setFullScreenIntent(fullPi, true)
                .build()
            nm.notify(1002, notif)
        } catch (_: Exception) {
        }

        try {
            startActivity(openIntent)
        } catch (_: Exception) {
        }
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
