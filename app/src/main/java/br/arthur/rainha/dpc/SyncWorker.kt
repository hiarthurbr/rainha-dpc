package br.arthur.rainha.dpc

import android.content.Context
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.Worker
import androidx.work.WorkerParameters
import java.util.concurrent.TimeUnit

/** Schedules management syncs with WorkManager, which survives reboots and retries when offline. */
object Sync {
    private const val PERIODIC_NAME = "dpc-sync-periodic"
    private const val ONE_TIME_NAME = "dpc-sync-now"

    /** Only one sync may run at a time; periodic, one-off and manual runs can overlap. */
    val LOCK = Any()

    private fun constraints() = Constraints.Builder()
        .setRequiredNetworkType(NetworkType.CONNECTED)
        .build()

    /** WorkManager's minimum period is 15 minutes, so the server's interval is clamped to that. */
    fun schedule(context: Context, intervalMinutes: Int) {
        val request = PeriodicWorkRequestBuilder<SyncWorker>(intervalMinutes.coerceIn(15, 1440).toLong(), TimeUnit.MINUTES)
            .setConstraints(constraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        WorkManager.getInstance(context)
            .enqueueUniquePeriodicWork(PERIODIC_NAME, ExistingPeriodicWorkPolicy.UPDATE, request)
    }

    /** Stops all scheduled and pending syncs (used when the device leaves server management). */
    fun cancel(context: Context) {
        val manager = WorkManager.getInstance(context)
        manager.cancelUniqueWork(PERIODIC_NAME)
        manager.cancelUniqueWork(ONE_TIME_NAME)
    }

    /** Syncs right now on a background thread (no WorkManager queue or backoff); [onDone] gets a message to show, on the main thread. */
    fun syncNowAsync(context: Context, onDone: (String) -> Unit) {
        val appContext = context.applicationContext
        val main = android.os.Handler(android.os.Looper.getMainLooper())
        Thread {
            val message = try {
                synchronized(LOCK) { DeviceAgent.sync(appContext) }
                LocalState(appContext).lastError?.let { "Falhou: $it" } ?: "Sincronizado."
            } catch (e: Exception) {
                "Falhou: ${e.message ?: e.javaClass.simpleName}"
            }
            main.post { onDone(message) }
        }.start()
    }

    fun runNow(context: Context) {
        val request = OneTimeWorkRequestBuilder<SyncWorker>()
            .setConstraints(constraints())
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 1, TimeUnit.MINUTES)
            .build()
        WorkManager.getInstance(context).enqueueUniqueWork(ONE_TIME_NAME, ExistingWorkPolicy.REPLACE, request)
    }
}

class SyncWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
    override fun doWork(): Result {
        return synchronized(Sync.LOCK) {
            when (DeviceAgent.sync(applicationContext)) {
                SyncResult.DONE -> Result.success()
                SyncResult.RETRY -> Result.retry()
            }
        }
    }
}
