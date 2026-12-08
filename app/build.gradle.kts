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

android {
    namespace = "br.arthur.rainha.dpc"
    compileSdk = 35

    defaultConfig {
        applicationId = "br.arthur.rainha.dpc"
        minSdk = 24
        targetSdk = 35
        versionCode = 2
        versionName = "0.2.0"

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
}
