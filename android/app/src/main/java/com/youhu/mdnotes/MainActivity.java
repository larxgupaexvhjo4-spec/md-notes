package com.youhu.mdnotes;

import android.os.Bundle;
import android.webkit.WebView;
import androidx.activity.OnBackPressedCallback;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ApkUpdaterPlugin.class);
        registerPlugin(LocalMdFilePlugin.class);
        registerPlugin(AppLockPlugin.class);
        registerPlugin(MigrationPackPlugin.class);
        super.onCreate(savedInstanceState);

        // 接管安卓全面屏左右边缘侧滑返回与物理返回键：优先回退上一级/取消当前操作模式，根目录直接回桌面
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                WebView webView = getBridge() != null ? getBridge().getWebView() : null;
                if (webView == null) {
                    moveTaskToBack(true);
                    return;
                }
                webView.evaluateJavascript(
                    "(function(){try{return (window.__mdNotesHandleBack && window.__mdNotesHandleBack()) ? '1' : '0';}catch(e){return '0';}})()",
                    value -> {
                        if (!"\"1\"".equals(value) && !"1".equals(value)) {
                            moveTaskToBack(true);
                        }
                    }
                );
            }
        });
    }
}
