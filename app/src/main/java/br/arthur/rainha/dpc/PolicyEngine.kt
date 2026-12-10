package br.arthur.rainha.dpc

import android.app.admin.DevicePolicyManager
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.os.UserManager
import org.json.JSONArray

/**
 * Enforces a [PolicyConfig] through DevicePolicyManager (device owner). Every call is idempotent, so the same
 * policy can be re-applied on each sync; that is also how apps installed later get hidden.
 */
object PolicyEngine {
    const val CHROME_PACKAGE = "com.android.chrome"
    const val KVAESITSO_PACKAGE = "de.mm20.launcher2.release"
    const val SETTINGS_PACKAGE = "com.android.settings"
    private const val ORGANIZATION_NAME = "Rainha das Sete"

    /**
     * Packages that are never hidden, whatever the policy says. Hiding them would break calls, emergency
     * dialling, Google Play services or the Android UI itself. The administrator controls everything else.
     */
    private val PROTECTED_PACKAGES = setOf(
        "android",
        "com.android.systemui",
        "com.android.phone",
        "com.android.server.telecom",
        "com.android.emergency",
        "com.android.providers.telephony",
        "com.google.android.gms",
        "com.google.android.gsf",
        // The Settings app stays reachable (Wi-Fi, for example, must always be configurable). What can be changed
        // there is governed by the "restrict system settings" policy through user restrictions.
        SETTINGS_PACKAGE,
        "com.android.settings.intelligence",
        "com.android.providers.settings",
        "com.android.permissioncontroller"
    )

    fun dpm(context: Context): DevicePolicyManager =
        context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager

    fun adminComponent(context: Context): ComponentName = ComponentName(context, AdminReceiver::class.java)

    fun isDeviceOwner(context: Context): Boolean = dpm(context).isDeviceOwnerApp(context.packageName)

    /**
     * Applies [config] to this device. Returns human-readable warnings for anything that could not be applied
     * (for example a package that disappeared mid-run). Restrictions are applied even if individual apps fail.
     */
    fun apply(context: Context, config: PolicyConfig): List<String> {
        val dpm = dpm(context)
        check(dpm.isDeviceOwnerApp(context.packageName)) {
            "Este app precisa ser o administrador do dispositivo (device owner)."
        }
        val admin = adminComponent(context)
        val warnings = mutableListOf<String>()

        // The DPC and the home launcher are always allowed; the administrator decides everything else.
        val allowed = config.allowedPackages + KVAESITSO_PACKAGE + context.packageName + SETTINGS_PACKAGE
        val protected = PROTECTED_PACKAGES + setOf(context.packageName, KVAESITSO_PACKAGE)

        warnings += applyAppBlocking(context, dpm, admin, config, allowed, protected)
        dpm.setLockTaskPackages(admin, allowed.distinct().toTypedArray())
        dpm.setOrganizationName(admin, ORGANIZATION_NAME)
        applyLockTaskFeatures(dpm, admin, config)

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            dpm.setStatusBarDisabled(admin, config.disableStatusBar)
        }

        applyRestrictions(dpm, admin, config)
        applyUninstallProtection(dpm, admin, config)
        warnings += applyChromeRestrictions(context, dpm, admin, config)
        pinHomeLauncher(context, dpm, admin)?.let { warnings += it }
        return warnings
    }

    /**
     * Applies the policy stored on this device. While enrollment is still pending (provisioned, no server policy
     * yet), app blocking is deferred so the device stays usable; restrictions are still applied.
     */
    fun applyStored(context: Context): List<String> {
        val state = LocalState(context)
        val config = ConfigStore.load(context)
        val pendingEnrollment = !state.isEnrolled && !state.pendingEnrollmentToken.isNullOrBlank()
        return apply(context, if (pendingEnrollment) config.copy(blockUnlistedApps = false) else config)
    }

    fun setUsbDebuggingAllowed(context: Context, allowed: Boolean) {
        val dpm = dpm(context)
        check(dpm.isDeviceOwnerApp(context.packageName)) {
            "Este app precisa ser o administrador do dispositivo para gerenciar a depuração USB."
        }
        val admin = adminComponent(context)
        if (allowed) {
            dpm.clearUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
        } else {
            dpm.addUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
        }
    }

    fun lockScreen(context: Context) {
        dpm(context).lockNow()
    }

    fun reboot(context: Context) {
        check(Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) { "Reinicialização remota requer Android 7.0 ou superior." }
        dpm(context).reboot(adminComponent(context))
    }

    /**
     * Hides every launchable or user-installed app that is not allowed. Apps hidden by an earlier run that are
     * now allowed (or uninstalled) are restored or forgotten.
     */
    private fun applyAppBlocking(
        context: Context,
        dpm: DevicePolicyManager,
        admin: ComponentName,
        config: PolicyConfig,
        allowed: Set<String>,
        protected: Set<String>
    ): List<String> {
        val warnings = mutableListOf<String>()
        warnings += restoreSystemApps(context, dpm, admin, config.allowedPackages)
        val state = LocalState(context)
        val launchable = InstalledApps.launchablePackageNames(context)
        val blocked: Set<String> = if (!config.blockUnlistedApps) {
            emptySet()
        } else {
            // Apps hidden by an earlier run are no longer listed by getInstalledApplications(0) (hidden means "not
            // installed for this user"), so they must be carried over or the next run would show them again.
            val stillBlocked = state.hiddenByPolicy.filter { it !in allowed && it !in protected }
            stillBlocked.toSet() + context.packageManager.getInstalledApplications(0)
                .asSequence()
                .map { it.packageName to it.flags }
                .filter { (packageName, flags) ->
                    packageName !in allowed &&
                        packageName !in protected &&
                        (flags and ApplicationInfo.FLAG_SYSTEM == 0 || packageName in launchable)
                }
                .map { it.first }
                .toSet()
        }

        for (packageName in state.hiddenByPolicy + blocked) {
            val shouldHide = packageName in blocked
            try {
                if (dpm.isApplicationHidden(admin, packageName) != shouldHide) {
                    dpm.setApplicationHidden(admin, packageName, shouldHide)
                }
            } catch (_: IllegalArgumentException) {
                // The package was uninstalled since the last run; nothing left to hide or show.
            } catch (e: SecurityException) {
                warnings += "Não foi possível ${if (shouldHide) "ocultar" else "reexibir"} $packageName: ${e.message}"
            }
        }
        state.hiddenByPolicy = blocked
        return warnings
    }

    /**
     * Provisioning can leave system apps "not installed for this user" (Chrome, OEM tools, ...): the app is still in
     * the system image, but removed for the user, so it shows up as "Not installed for this user" and has no icon.
     * Showing an app is not enough then; it has to be installed (and enabled) again, which only the device owner can do.
     */
    private fun restoreSystemApps(context: Context, dpm: DevicePolicyManager, admin: ComponentName, packages: Set<String>): List<String> {
        val warnings = mutableListOf<String>()
        val pm = context.packageManager
        for (packageName in packages) {
            if (packageName == context.packageName) continue
            try {
                if (!needsRestore(pm, packageName)) continue
                dpm.enableSystemApp(admin, packageName)
                if (needsRestore(pm, packageName) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                    dpm.installExistingPackage(admin, packageName)
                }
                if (needsRestore(pm, packageName)) warnings += "Não foi possível reinstalar $packageName para este usuário."
            } catch (_: PackageManager.NameNotFoundException) {
                // Not on this device at all; nothing to restore.
            } catch (e: IllegalArgumentException) {
                warnings += "$packageName não é um app de sistema e não pode ser restaurado (${e.message})."
            } catch (e: SecurityException) {
                warnings += "Não foi possível restaurar $packageName: ${e.message}"
            }
        }
        return warnings
    }

    /** True when the package exists in the system image but is uninstalled or disabled for this user. */
    @Suppress("DEPRECATION")
    private fun needsRestore(pm: PackageManager, packageName: String): Boolean {
        val info = pm.getApplicationInfo(packageName, PackageManager.MATCH_UNINSTALLED_PACKAGES)
        return info.flags and ApplicationInfo.FLAG_INSTALLED == 0 || !info.enabled
    }

    private fun applyLockTaskFeatures(dpm: DevicePolicyManager, admin: ComponentName, config: PolicyConfig) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return
        val features = if (config.kioskMode) {
            // Keep the power menu available for operational recovery; Recents and keyguard stay disabled while in
            // lock-task mode. With the status bar allowed, the notification shade (and the quick settings in it) must
            // be enabled explicitly: SYSTEM_INFO alone only draws the clock and icons, and pulling the bar down does
            // nothing. NOTIFICATIONS can only be combined with HOME, which also gives the Home button.
            DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS or
                (if (config.disableStatusBar) 0 else
                    DevicePolicyManager.LOCK_TASK_FEATURE_SYSTEM_INFO or
                        DevicePolicyManager.LOCK_TASK_FEATURE_NOTIFICATIONS or
                        DevicePolicyManager.LOCK_TASK_FEATURE_HOME)
        } else {
            DevicePolicyManager.LOCK_TASK_FEATURE_HOME or
                DevicePolicyManager.LOCK_TASK_FEATURE_OVERVIEW or
                DevicePolicyManager.LOCK_TASK_FEATURE_NOTIFICATIONS or
                DevicePolicyManager.LOCK_TASK_FEATURE_GLOBAL_ACTIONS
        }
        dpm.setLockTaskFeatures(admin, features)
    }

    /**
     * Blocks reset, reflashing, safe boot, account and user changes, and clock tampering. Each restriction is
     * added or cleared explicitly so relaxing a policy really relaxes the device.
     */
    private fun applyRestrictions(dpm: DevicePolicyManager, admin: ComponentName, config: PolicyConfig) {
        val restrictions = buildList {
            add(UserManager.DISALLOW_FACTORY_RESET)
            add(UserManager.DISALLOW_SAFE_BOOT)
            add(UserManager.DISALLOW_ADD_USER)
            add(UserManager.DISALLOW_REMOVE_USER)
            add(UserManager.DISALLOW_USB_FILE_TRANSFER)
            add(UserManager.DISALLOW_INSTALL_UNKNOWN_SOURCES)
            add(UserManager.DISALLOW_UNINSTALL_APPS)
            add(UserManager.DISALLOW_APPS_CONTROL)
            add(UserManager.DISALLOW_CONFIG_BLUETOOTH)
            add(UserManager.DISALLOW_CONFIG_LOCATION)
            add(UserManager.DISALLOW_MODIFY_ACCOUNTS)
            add(UserManager.DISALLOW_CONFIG_CREDENTIALS)
            add(UserManager.DISALLOW_CONFIG_VPN)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) add(UserManager.DISALLOW_NETWORK_RESET)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                add(UserManager.DISALLOW_CONFIG_DATE_TIME)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) add(UserManager.DISALLOW_CONFIG_PRIVATE_DNS)
        }
        restrictions.forEach { restriction ->
            if (config.restrictSystemSettings) dpm.addUserRestriction(admin, restriction)
            else dpm.clearUserRestriction(admin, restriction)
        }
        // The network must never be locked out: without Wi-Fi the device cannot reach the management server.
        dpm.clearUserRestriction(admin, UserManager.DISALLOW_CONFIG_WIFI)
        // USB debugging is restricted by default; the on-device admin screen lifts it only while it is open.
        dpm.addUserRestriction(admin, UserManager.DISALLOW_DEBUGGING_FEATURES)
    }

    /** The DPC and the launcher cannot be uninstalled by the user while restrictions are on. */
    private fun applyUninstallProtection(dpm: DevicePolicyManager, admin: ComponentName, config: PolicyConfig) {
        listOf(BuildConfig.APPLICATION_ID, KVAESITSO_PACKAGE).forEach { packageName ->
            runCatching { dpm.setUninstallBlocked(admin, packageName, config.restrictSystemSettings) }
        }
    }

    private fun applyChromeRestrictions(
        context: Context,
        dpm: DevicePolicyManager,
        admin: ComponentName,
        config: PolicyConfig
    ): List<String> {
        val chromeInstalled = try {
            context.packageManager.getPackageInfo(CHROME_PACKAGE, 0)
            true
        } catch (_: PackageManager.NameNotFoundException) {
            false
        }
        if (!chromeInstalled) return emptyList()

        val restrictions = Bundle()
        if (config.chromeHomepage.isNotBlank()) {
            restrictions.putString("HomepageLocation", config.chromeHomepage.trim())
        }
        if (config.chromeBlocklist.isNotEmpty()) {
            // Chrome's Android restriction schema represents list policies as JSON strings.
            restrictions.putString("URLBlocklist", JSONArray(config.chromeBlocklist).toString())
        }
        if (config.chromeAllowlist.isNotEmpty()) {
            restrictions.putString("URLAllowlist", JSONArray(config.chromeAllowlist).toString())
        }
        if (config.disableChromeIncognito) {
            restrictions.putInt("IncognitoModeAvailability", 1)
        }
        val failure = runCatching { dpm.setApplicationRestrictions(admin, CHROME_PACKAGE, restrictions) }
            .exceptionOrNull()
        return if (failure == null) emptyList() else listOf("Chrome: ${failure.message ?: failure.javaClass.simpleName}")
    }

    /** Makes the launcher the persistent HOME app. Returns a warning when it is not installed yet. */
    private fun pinHomeLauncher(context: Context, dpm: DevicePolicyManager, admin: ComponentName): String? {
        val homeIntent = Intent(Intent.ACTION_MAIN)
            .addCategory(Intent.CATEGORY_HOME)
            .addCategory(Intent.CATEGORY_DEFAULT)
            .setPackage(KVAESITSO_PACKAGE)
        val homeActivity = context.packageManager.queryIntentActivities(
            homeIntent,
            PackageManager.MATCH_DEFAULT_ONLY
        ).firstOrNull()?.activityInfo
            ?: return "Launcher $KVAESITSO_PACKAGE não está instalado; o aparelho não terá tela inicial gerenciada."

        val filter = IntentFilter(Intent.ACTION_MAIN).apply {
            addCategory(Intent.CATEGORY_HOME)
            addCategory(Intent.CATEGORY_DEFAULT)
        }
        dpm.addPersistentPreferredActivity(admin, filter, ComponentName(homeActivity.packageName, homeActivity.name))
        return null
    }
}
