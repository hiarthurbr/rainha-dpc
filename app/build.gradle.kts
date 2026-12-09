plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Build-time configuration. Set these in CI (repository variables) or in ~/.gradle/gradle.properties.
//   DPC_POLICY_PUBLIC_KEY  base64 SubjectPublicKeyInfo of the server's policy signing key (public, not secret).
//   DPC_SERVER_URL         default management server URL (https://...). Enrollment QR codes can override it.
val policyPublicKey: String = (findProperty("dpc.policyPublicKey") as String?)
    ?: System.getenv("DPC_POLICY_PUBLIC_KEY")
    ?: ""
val defaultServerUrl: String = (findProperty("dpc.serverUrl") as String?)
    ?: System.getenv("DPC_SERVER_URL")
    ?: ""
// The CI numbers every build (GITHUB_RUN_NUMBER) so that devices can tell a newer APK from the one they run, and
// Android accepts it as an update. Local builds keep the defaults.
//   DPC_VERSION_CODE  integer, must increase with every published APK.
//   DPC_VERSION_NAME  shown in the panel and in the admin screen.
val appVersionCode: Int = ((findProperty("dpc.versionCode") as String?) ?: System.getenv("DPC_VERSION_CODE"))
    ?.toIntOrNull()?.takeIf { it > 0 } ?: 2
val appVersionName: String = (findProperty("dpc.versionName") as String?)
    ?: System.getenv("DPC_VERSION_NAME")?.takeIf { it.isNotBlank() }
    ?: "0.2.0"

android {
    namespace = "br.arthur.rainha.dpc"
    compileSdk = 35

    defaultConfig {
        applicationId = "br.arthur.rainha.dpc"
        minSdk = 24
        targetSdk = 35
        versionCode = appVersionCode
        versionName = appVersionName

        buildConfigField("String", "POLICY_PUBLIC_KEY", "\"$policyPublicKey\"")
        buildConfigField("String", "DEFAULT_SERVER_URL", "\"$defaultServerUrl\"")
    }

    buildFeatures {
        buildConfig = true
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro"
            )
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.work:work-runtime:2.9.1")
    // Font loading (ResourcesCompat) for API 24-25; already pulled in by WorkManager, declared because Ui.kt uses it directly.
    implementation("androidx.core:core:1.13.1")
}
