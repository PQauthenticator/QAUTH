package app.qauth.mobile;

import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import com.google.androidbrowserhelper.trusted.LauncherActivity;

public final class MainActivity extends LauncherActivity {
    @Override protected void onCreate(Bundle savedState) {
        // Launcher only. Never forward an external URI, extras or granted files.
        setIntent(new Intent(Intent.ACTION_MAIN).setClass(this, MainActivity.class));
        super.onCreate(savedState);
    }

    @Override protected Uri getLaunchingUrl() {
        return Uri.parse("https://qauth.tech/");
    }
}
