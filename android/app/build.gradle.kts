plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
}

android {
    namespace = "com.quantum.browser"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.quantum.browser"
        minSdk = 29
        targetSdk = 36
        // CI builds number themselves from the GitHub run, so each APK installs as an update.
        val run = System.getenv("GITHUB_RUN_NUMBER")?.toIntOrNull() ?: 1
        versionCode = run
        versionName = "1.1.$run"
    }

    signingConfigs {
        // A fixed debug key in the repo, so every test APK is signed the same way and installs
        // over the previous one. (CI used a new random debug key each run, so updates failed.)
        getByName("debug") {
            storeFile = file("debug.keystore")
            storePassword = "android"
            keyAlias = "androiddebugkey"
            keyPassword = "android"
        }
        // Release signing comes from environment variables so the keystore is never committed.
        create("release") {
            val ks = System.getenv("QUANTUM_KEYSTORE")
            if (ks != null) {
                storeFile = file(ks)
                storePassword = System.getenv("QUANTUM_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("QUANTUM_KEY_ALIAS")
                keyPassword = System.getenv("QUANTUM_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (System.getenv("QUANTUM_KEYSTORE") != null) signingConfig = signingConfigs.getByName("release")
        }
        debug {
            applicationIdSuffix = ".debug"
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        buildConfig = false
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(org.jetbrains.kotlin.gradle.dsl.JvmTarget.JVM_17)
    }
}

dependencies {
    // The app uses the Android framework + Kotlin stdlib, plus androidx.webkit only for the
    // separate cookie jar (WebView profiles) that private tabs use where the phone supports it.
    implementation(libs.androidx.webkit)
    testImplementation(libs.junit)
}
