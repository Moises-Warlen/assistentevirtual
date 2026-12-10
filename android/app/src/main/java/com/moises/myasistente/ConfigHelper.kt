package com.moises.myasistente

import android.content.Context
import android.net.Uri

object ConfigHelper {
    private const val PREFS = "aura_prefs"
    private const val KEY_URL = "server_url"
    private const val KEY_TOKEN = "server_token"
    private const val KEY_WAKE_WORD = "wake_word_24h"
    private const val KEY_NOME_ASSISTENTE = "nome_assistente"
    private const val DEFAULT_URL = "http://192.168.0.11:3456"

    fun salvarUrlCompleta(context: Context, rawUrl: String) {
        salvarUrlEToken(context, rawUrl, "")
    }

    fun salvarUrlEToken(context: Context, rawUrl: String, rawTokenManual: String = "") {
        val limpa = rawUrl.trim().trimEnd('/')
        var base = limpa
        var token = rawTokenManual.trim()
        try {
            val uri = Uri.parse(limpa)
            val t = uri.getQueryParameter("token")
            if (!t.isNullOrBlank()) {
                token = t.trim()
                base = "${uri.scheme}://${uri.authority}"
            }
        } catch (_: Exception) {
        }
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_URL, base.ifBlank { DEFAULT_URL })
            .putString(KEY_TOKEN, token)
            .apply()
    }

    fun obterBaseUrl(context: Context): String {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_URL, DEFAULT_URL) ?: DEFAULT_URL
    }

    fun obterToken(context: Context): String {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_TOKEN, "") ?: ""
    }

    fun obterUrlWebView(context: Context): String {
        val base = obterBaseUrl(context)
        val token = obterToken(context)
        return if (token.isNotBlank()) "$base/?token=${Uri.encode(token)}" else base
    }

    fun salvarWakeWordAtivo(context: Context, ativo: Boolean) {
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putBoolean(KEY_WAKE_WORD, ativo)
            .apply()
    }

    fun isWakeWordAtivo(context: Context): Boolean {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getBoolean(KEY_WAKE_WORD, false)
    }

    fun salvarNomeAssistente(context: Context, nome: String) {
        val limpo = nome.trim()
        if (limpo.isBlank()) return
        context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
            .putString(KEY_NOME_ASSISTENTE, limpo.take(32))
            .apply()
    }

    fun obterNomeAssistente(context: Context): String {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
            .getString(KEY_NOME_ASSISTENTE, "Aura")?.ifBlank { "Aura" } ?: "Aura"
    }
}
