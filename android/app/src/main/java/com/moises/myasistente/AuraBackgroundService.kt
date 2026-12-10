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
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.text.Normalizer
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
        @Volatile var pausadoParaApp = false
    }

    private var scheduler: ScheduledExecutorService? = null
    private val alarmesAgendados = mutableSetOf<String>()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var speechRecognizer: SpeechRecognizer? = null
    private var escutandoWakeWord = false
    private var ultimoWakeMs = 0L
    private var partialWakeLock: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        iniciarNotificacaoPersistente()
        scheduler = Executors.newSingleThreadScheduledExecutor().apply {
            scheduleAtFixedRate({ sincronizarAlarmes() }, 2, 30, TimeUnit.SECONDS)
        }
        Executors.newSingleThreadExecutor().execute { sincronizarSmsRecentes() }
        atualizarEstadoWakeWord()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PAUSE_WAKE -> {
                pausadoParaApp = true
                pararWakeWord()
            }
            ACTION_RESUME_WAKE -> {
                pausadoParaApp = false
                atualizarEstadoWakeWord()
            }
            ACTION_TOGGLE_WAKE, ACTION_UPDATE_NAME -> {
                atualizarEstadoWakeWord()
            }
            else -> {
                if (!pausadoParaApp && !escutandoWakeWord && ConfigHelper.isWakeWordAtivo(this)) {
                    atualizarEstadoWakeWord()
                }
            }
        }
        return START_STICKY
    }

    override fun onDestroy() {
        scheduler?.shutdownNow()
        pararWakeWord()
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

        val pi = PendingIntent.getActivity(
            this,
            100,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val wake = ConfigHelper.isWakeWordAtivo(this)
        val nome = ConfigHelper.obterNomeAssistente(this)
        val notif = NotificationCompat.Builder(this, channelId)
            .setSmallIcon(android.R.drawable.ic_btn_speak_now)
            .setContentTitle("$nome ativo em segundo plano")
            .setContentText(
                if (wake) "Ouvindo '$nome' mesmo com tela apagada • SMS e WhatsApp"
                else "Monitorando alarmes, SMS e WhatsApp"
            )
            .setOngoing(true)
            .setContentIntent(pi)
            .build()

        startForeground(1001, notif)
    }

    private fun atualizarEstadoWakeWord() {
        iniciarNotificacaoPersistente()
        if (!pausadoParaApp && ConfigHelper.isWakeWordAtivo(this)) {
            iniciarWakeWordLoop()
        } else {
            pararWakeWord()
        }
    }

    private fun garantirPartialWakeLock() {
        try {
            if (partialWakeLock?.isHeld == true) return
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            partialWakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Aura:Escuta24h").apply {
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

    private fun pararWakeWord() {
        escutandoWakeWord = false
        liberarPartialWakeLock()
        mainHandler.post {
            try {
                speechRecognizer?.destroy()
            } catch (_: Exception) {
            }
            speechRecognizer = null
        }
    }

    private fun iniciarWakeWordLoop() {
        val permAudio = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED
        if (!permAudio) return
        garantirPartialWakeLock()
        if (escutandoWakeWord) return
        escutandoWakeWord = true
        mainHandler.post { iniciarReconhecimentoSilencioso() }
    }

    private fun iniciarReconhecimentoSilencioso() {
        if (!escutandoWakeWord || !ConfigHelper.isWakeWordAtivo(this)) return
        if (!SpeechRecognizer.isRecognitionAvailable(this)) return

        try {
            speechRecognizer?.destroy()
            val sr = SpeechRecognizer.createSpeechRecognizer(this)
            speechRecognizer = sr

            sr.setRecognitionListener(object : RecognitionListener {
                override fun onReadyForSpeech(params: Bundle?) {}
                override fun onBeginningOfSpeech() {}
                override fun onRmsChanged(rmsdB: Float) {}
                override fun onBufferReceived(buffer: ByteArray?) {}
                override fun onEndOfSpeech() {}
                override fun onEvent(eventType: Int, params: Bundle?) {}

                override fun onPartialResults(partialResults: Bundle?) {
                    val lista = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: return
                    verificarTrechoWake(lista.firstOrNull() ?: "", apenasParcial = true)
                }

                override fun onResults(results: Bundle?) {
                    val lista = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION) ?: emptyList()
                    val texto = lista.firstOrNull() ?: ""
                    val despertou = verificarTrechoWake(texto, apenasParcial = false)
                    if (!despertou && texto.length >= 16) {
                        // Encaminha conversa ambiente relevante para o diário
                        Executors.newSingleThreadExecutor().execute {
                            HttpHelper.postJson(
                                applicationContext,
                                "/api/escuta",
                                JSONObject().apply {
                                    put("texto", texto)
                                    put("fonte", "escuta_nativa_24h")
                                }
                            )
                        }
                    }
                    reagendarReconhecimento(450L)
                }

                override fun onError(error: Int) {
                    reagendarReconhecimento(1200L)
                }
            })

            val intent = Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
                putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
                putExtra(RecognizerIntent.EXTRA_LANGUAGE, "pt-BR")
                putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
                putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            }
            sr.startListening(intent)
        } catch (_: Exception) {
            reagendarReconhecimento(2500L)
        }
    }

    private fun reagendarReconhecimento(delayMs: Long) {
        if (!escutandoWakeWord || !ConfigHelper.isWakeWordAtivo(this)) return
        mainHandler.postDelayed({ iniciarReconhecimentoSilencioso() }, delayMs)
    }

    private fun verificarTrechoWake(textoRaw: String, apenasParcial: Boolean): Boolean {
        if (textoRaw.isBlank()) return false
        val agora = System.currentTimeMillis()
        if (agora - ultimoWakeMs < 3500L) return false

        val norm = Normalizer.normalize(textoRaw, Normalizer.Form.NFD)
            .replace(Regex("[\\u0300-\\u036f]"), "")
            .lowercase()
            .replace(Regex("\\s+"), " ")
            .trim()

        val nomeCustom = Normalizer.normalize(ConfigHelper.obterNomeAssistente(this), Normalizer.Form.NFD)
            .replace(Regex("[\\u0300-\\u036f]"), "")
            .lowercase()
            .trim()
            .ifBlank { "aura" }

        val escaped = Regex.escape(nomeCustom)
        val padraoNome = if (nomeCustom == "aura") {
            "(?:aura|(?:oi|ei|ola|fala|hey|ok)\\s+(?:aura|laura|ora))"
        } else {
            "(?:(?:oi|ei|ola|fala|hey|ok)\\s+)?(?:$escaped|aura)"
        }
        val re = Regex("(?:^|\\b)$padraoNome\\b[,:;!?\\s]*(.*)$")
        val match = re.find(norm) ?: return false
        val comando = match.groupValues[1].trim()

        if (apenasParcial && comando.isNotBlank()) {
            // Aguarda o resultado final com a frase completa
            return false
        }

        ultimoWakeMs = agora
        acordarTelaEEntregarComando(comando)
        return true
    }

    private fun acordarTelaEEntregarComando(comando: String) {
        try {
            val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
            @Suppress("DEPRECATION")
            val wl = pm.newWakeLock(
                PowerManager.SCREEN_BRIGHT_WAKE_LOCK or PowerManager.ACQUIRE_CAUSES_WAKEUP,
                "Aura:WakeWord"
            )
            wl.acquire(6000L)
        } catch (_: Exception) {
        }

        val openIntent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra(EXTRA_COMANDO_VOZ, comando)
        }

        // Em Android 10+, FullScreenIntent garante abertura por cima da tela apagada/bloqueada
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
                .setContentText(comando.ifBlank { "Pode falar" })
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
                Uri.parse("content://sms/inbox"),
                arrayOf("address", "body", "date"),
                null,
                null,
                "date DESC LIMIT 10"
            ) ?: return

            cursor.use { c ->
                val idxAddr = c.getColumnIndex("address")
                val idxBody = c.getColumnIndex("body")
                while (c.moveToNext()) {
                    val remetente = if (idxAddr >= 0) c.getString(idxAddr) ?: "SMS" else "SMS"
                    val texto = if (idxBody >= 0) c.getString(idxBody) ?: "" else ""
                    if (texto.isNotBlank()) {
                        HttpHelper.postJson(
                            this,
                            "/api/sms-android",
                            JSONObject().apply {
                                put("remetente", remetente)
                                put("texto", texto)
                            }
                        )
                    }
                }
            }
        } catch (_: Exception) {
        }
    }
}
