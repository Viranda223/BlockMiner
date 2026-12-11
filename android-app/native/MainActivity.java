package com.blockminer.puzzle;

import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.activity.EdgeToEdge;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.WebViewListener;

/**
 * Block Miner: игра на весь экран, как в Telegram (просьба владельца 11.12.2026).
 * Строка состояния и навигация скрыты (появляются по свайпу от края). Игра рисует и под вырезом камеры:
 * фон игры уходит до самого края, а отступ для кнопок передаём в страницу теми же CSS-переменными,
 * что даёт Telegram (--tg-safe-area-inset-top/bottom), — index.html не меняется.
 * Встроенную обработку отступов Capacitor выключили (insetsHandling: disable): она делала тёмную полосу сверху.
 */
public class MainActivity extends BridgeActivity {

    private static final int BG = Color.rgb(11, 13, 20); // #0b0d14 — фон игры
    private int insetTop = 0, insetBottom = 0; // в CSS-пикселях

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        getWindow().getDecorView().setBackgroundColor(BG);
        getWindow().setBackgroundDrawable(new android.graphics.drawable.ColorDrawable(BG));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_ALWAYS
                : WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        View decor = getWindow().getDecorView();
        ViewCompat.setOnApplyWindowInsetsListener(decor, (v, insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout());
            boolean ime = insets.isVisible(WindowInsetsCompat.Type.ime());
            // Без полей: страница во весь экран. Поднимаем её только над открытой клавиатурой (ввод ника).
            v.setPadding(0, 0, 0, ime ? insets.getInsets(WindowInsetsCompat.Type.ime()).bottom : 0);
            float d = getResources().getDisplayMetrics().density;
            insetTop = Math.round(bars.top / d);
            insetBottom = Math.round(bars.bottom / d);
            pushInsets();
            return insets;
        });
        if (getBridge() != null) {
            getBridge().addWebViewListener(new WebViewListener() {
                @Override
                public void onPageLoaded(WebView webView) { pushInsets(); }
            });
        }
        hideBars();
        ViewCompat.requestApplyInsets(decor);
    }

    /** Передаём отступы в страницу так же, как это делает Telegram. */
    private void pushInsets() {
        if (getBridge() == null || getBridge().getWebView() == null) return;
        final String js = "(function(s){s.setProperty('--tg-safe-area-inset-top','" + insetTop + "px');"
            + "s.setProperty('--tg-safe-area-inset-bottom','" + insetBottom + "px');})(document.documentElement.style)";
        getBridge().getWebView().post(() -> getBridge().getWebView().evaluateJavascript(js, null));
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (hasFocus) hideBars(); // после возврата в игру снова прячем
    }

    private void hideBars() {
        WindowInsetsControllerCompat c = WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView());
        c.setSystemBarsBehavior(WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
        c.hide(WindowInsetsCompat.Type.systemBars());
    }
}
