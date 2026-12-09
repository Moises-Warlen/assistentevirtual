package com.moises.myasistente

import android.content.Context
import org.json.JSONObject
import java.io.BufferedReader
import java.io.InputStreamReader
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.URL

object HttpHelper {
    fun postJson(context: Context, path: String, body: JSONObject): String? {
        return request(context, "POST", path, body.toString())
    }

    fun get(context: Context, path: String): String? {
        return request(context, "GET", path, null)
    }

    private fun request(context: Context, method: String, path: String, jsonBody: String?): String? {
        val base = ConfigHelper.obterBaseUrl(context).trimEnd('/')
        val token = ConfigHelper.obterToken(context)
        var conn: HttpURLConnection? = null
        return try {
            conn = (URL("$base$path").openConnection() as HttpURLConnection).apply {
                requestMethod = method
                connectTimeout = 7000
                readTimeout = 10000
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                if (token.isNotBlank()) {
                    setRequestProperty("X-Assistente-Token", token)
                }
                if (jsonBody != null) {
                    doOutput = true
                    OutputStreamWriter(outputStream, Charsets.UTF_8).use { it.write(jsonBody) }
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            if (stream == null) return null
            BufferedReader(InputStreamReader(stream, Charsets.UTF_8)).use { it.readText() }
        } catch (_: Exception) {
            null
        } finally {
            conn?.disconnect()
        }
    }
}
