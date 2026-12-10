package com.moises.myasistente

import android.accessibilityservice.AccessibilityService
import android.os.Build
import android.os.Bundle
import android.view.accessibility.AccessibilityEvent
import android.view.accessibility.AccessibilityNodeInfo

class AuraAccessibilityService : AccessibilityService() {
    companion object {
        @Volatile
        var instance: AuraAccessibilityService? = null
    }

    override fun onServiceConnected() {
        super.onServiceConnected()
        instance = this
    }

    override fun onAccessibilityEvent(event: AccessibilityEvent?) {
        // Evento observado sob demanda pelos comandos do usuário
    }

    override fun onInterrupt() {}

    override fun onDestroy() {
        if (instance === this) instance = null
        super.onDestroy()
    }

    fun executarAcao(acao: String): Boolean {
        return when (acao.lowercase().trim()) {
            "voltar" -> performGlobalAction(GLOBAL_ACTION_BACK)
            "home" -> performGlobalAction(GLOBAL_ACTION_HOME)
            "recentes" -> performGlobalAction(GLOBAL_ACTION_RECENTS)
            "notificacoes" -> performGlobalAction(GLOBAL_ACTION_NOTIFICATIONS)
            "bloquear_tela" -> {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    performGlobalAction(GLOBAL_ACTION_LOCK_SCREEN)
                } else {
                    false
                }
            }
            "rolar_baixo" -> rolarTela(frente = true)
            "rolar_cima" -> rolarTela(frente = false)
            else -> false
        }
    }

    private fun rolarTela(frente: Boolean): Boolean {
        val root = rootInActiveWindow ?: return false
        val alvo = encontrarNoRolavel(root) ?: return false
        val acao = if (frente) {
            AccessibilityNodeInfo.ACTION_SCROLL_FORWARD
        } else {
            AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD
        }
        return alvo.performAction(acao)
    }

    private fun encontrarNoRolavel(node: AccessibilityNodeInfo?): AccessibilityNodeInfo? {
        if (node == null) return null
        if (node.isScrollable) return node
        for (i in 0 until node.childCount) {
            val found = encontrarNoRolavel(node.getChild(i))
            if (found != null) return found
        }
        return null
    }

    fun clicarPorTexto(texto: String): Boolean {
        val alvo = texto.trim()
        if (alvo.isBlank()) return false
        val root = rootInActiveWindow ?: return false
        val encontrados = root.findAccessibilityNodeInfosByText(alvo) ?: return false
        for (no in encontrados) {
            var atual: AccessibilityNodeInfo? = no
            var nivel = 0
            while (atual != null && nivel < 5) {
                if (atual.isClickable) {
                    if (atual.performAction(AccessibilityNodeInfo.ACTION_CLICK)) {
                        return true
                    }
                }
                atual = atual.parent
                nivel++
            }
        }
        return false
    }

    fun lerTextoDaTela(): String {
        val root = rootInActiveWindow ?: return ""
        val sb = StringBuilder()
        coletarTextos(root, sb, 1500)
        return sb.toString().trim()
    }

    private fun coletarTextos(node: AccessibilityNodeInfo?, sb: StringBuilder, limite: Int) {
        if (node == null || sb.length >= limite) return
        if (node.isPassword) return

        val txt = node.text?.toString()?.trim()
        val desc = node.contentDescription?.toString()?.trim()
        val trecho = when {
            !txt.isNullOrBlank() -> txt
            !desc.isNullOrBlank() -> desc
            else -> null
        }

        if (trecho != null && sb.indexOf(trecho) < 0) {
            if (sb.isNotEmpty()) sb.append(" | ")
            sb.append(trecho)
        }

        for (i in 0 until node.childCount) {
            if (sb.length >= limite) break
            coletarTextos(node.getChild(i), sb, limite)
        }
    }
}
