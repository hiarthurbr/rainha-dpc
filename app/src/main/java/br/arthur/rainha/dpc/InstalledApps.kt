package br.arthur.rainha.dpc

import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ResolveInfo
import android.graphics.drawable.Drawable

object InstalledApps {
    /** versionCode of an installed package (also hidden ones), or null when it is not on the device. */
    fun versionCode(context: Context, packageName: String): Long? = try {
        @Suppress("DEPRECATION")
        val info = context.packageManager.getPackageInfo(packageName, PackageManager.MATCH_UNINSTALLED_PACKAGES)
        if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.P) info.longVersionCode else info.versionCode.toLong()
    } catch (_: PackageManager.NameNotFoundException) {
        null
    }

    /** Apps with a launcher icon, system apps included, excluding this DPC. Sorted by label. */
    fun launchableApps(context: Context): List<ResolveInfo> {
        val intent = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        return context.packageManager.queryIntentActivities(intent, 0)
            .filter { it.activityInfo.packageName != context.packageName }
            .distinctBy { it.activityInfo.packageName }
            .sortedBy { it.loadLabel(context.packageManager).toString().lowercase() }
    }

    fun launchablePackageNames(context: Context): Set<String> =
        launchableApps(context).map { it.activityInfo.packageName }.toSet()

    data class Entry(val packageName: String, val label: String, val icon: Drawable?)

    /**
     * Apps the administrator can allow or block: the ones with a launcher icon plus the ones this DPC hid earlier.
     * Hidden apps are "not installed for this user" as far as the system is concerned, so they have no launcher
     * entry anymore and would otherwise be impossible to bring back from the on-device screen.
     */
    fun manageableApps(context: Context): List<Entry> {
        val pm = context.packageManager
        val entries = linkedMapOf<String, Entry>()
        launchableApps(context).forEach {
            val packageName = it.activityInfo.packageName
            entries[packageName] = Entry(packageName, it.loadLabel(pm).toString(), it.loadIcon(pm))
        }
        val extra = LocalState(context).hiddenByPolicy + ConfigStore.load(context).allowedPackages
        for (packageName in extra) {
            if (packageName in entries || packageName == context.packageName) continue
            val info = try {
                @Suppress("DEPRECATION")
                pm.getApplicationInfo(packageName, PackageManager.MATCH_UNINSTALLED_PACKAGES)
            } catch (_: Exception) {
                continue // not on this device at all
            }
            val label = runCatching { info.loadLabel(pm).toString() }.getOrDefault(packageName)
            entries[packageName] = Entry(packageName, label, runCatching { info.loadIcon(pm) }.getOrNull())
        }
        return entries.values.sortedBy { it.label.lowercase() }
    }
}
