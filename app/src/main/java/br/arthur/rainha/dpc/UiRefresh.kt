package br.arthur.rainha.dpc

import android.app.Activity
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.os.Build
import android.os.Handler
import android.os.Looper

/**
 * Tells open screens that something they show may have changed: a sync finished (policy applied, apps installed
 * or removed) or the system added/removed/updated a package. Installed apps take a moment to become visible, so
 * screens redraw on these events instead of waiting for the next manual open.
 */
object UiRefresh {
    private const val ACTION = "br.arthur.rainha.dpc.STATE_CHANGED"
    private const val DEBOUNCE_MS = 700L

    fun notifyChanged(context: Context) {
        context.sendBroadcast(Intent(ACTION).setPackage(context.packageName))
    }

    /** Calls [onChange] on the main thread (debounced) until the returned function is invoked. */
    fun listen(activity: Activity, onChange: () -> Unit): () -> Unit {
        val handler = Handler(Looper.getMainLooper())
        val redraw = Runnable { if (!activity.isFinishing) onChange() }
        val receiver = object : BroadcastReceiver() {
            override fun onReceive(context: Context, intent: Intent) {
                handler.removeCallbacks(redraw)
                handler.postDelayed(redraw, DEBOUNCE_MS)
            }
        }
        val own = IntentFilter(ACTION)
        val packages = IntentFilter().apply {
            addAction(Intent.ACTION_PACKAGE_ADDED)
            addAction(Intent.ACTION_PACKAGE_REMOVED)
            addAction(Intent.ACTION_PACKAGE_CHANGED)
            addAction(Intent.ACTION_PACKAGE_REPLACED)
            addDataScheme("package")
        }
        for (filter in listOf(own, packages)) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                activity.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
            } else {
                @Suppress("UnspecifiedRegisterReceiverFlag")
                activity.registerReceiver(receiver, filter)
            }
        }
        return {
            handler.removeCallbacks(redraw)
            try {
                activity.unregisterReceiver(receiver)
            } catch (_: IllegalArgumentException) {
                // Already unregistered.
            }
        }
    }
}
