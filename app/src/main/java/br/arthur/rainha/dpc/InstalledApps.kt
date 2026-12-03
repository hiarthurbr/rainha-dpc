package br.arthur.rainha.dpc

import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo

object InstalledApps {
    fun launchableApps(context: Context): List<ResolveInfo> {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return context.packageManager.queryIntentActivities(intent, 0)
            .filter { it.activityInfo.packageName != context.packageName }
            .distinctBy { it.activityInfo.packageName }
            .sortedBy { it.loadLabel(context.packageManager).toString().lowercase() }
    }

    fun systemApps(context: Context, hiddenPackages: Set<String>): List<ApplicationInfo> {
        return context.packageManager.getInstalledApplications(
            PackageManager.MATCH_DISABLED_COMPONENTS or PackageManager.MATCH_UNINSTALLED_PACKAGES
        ).filter {
            it.flags and ApplicationInfo.FLAG_SYSTEM != 0 &&
                    (it.flags and ApplicationInfo.FLAG_INSTALLED != 0 || it.packageName in hiddenPackages) &&
                    it.packageName != context.packageName &&
                    it.packageName != PolicyEngine.KVAESITSO_PACKAGE
        }.distinctBy { it.packageName }
            .sortedBy { it.loadLabel(context.packageManager).toString().lowercase() }
    }
}
