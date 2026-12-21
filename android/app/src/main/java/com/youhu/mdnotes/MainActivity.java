package com.youhu.mdnotes;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        registerPlugin(LocalMdFilePlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(MigrationPackPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
