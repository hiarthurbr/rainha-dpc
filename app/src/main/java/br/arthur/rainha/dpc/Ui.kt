package br.arthur.rainha.dpc

import android.content.Context
import android.content.res.ColorStateList
import android.graphics.Typeface
import android.graphics.drawable.Drawable
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.RippleDrawable
import android.os.Build
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowInsets
import android.widget.Button
import android.widget.CheckBox
import android.widget.EditText
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.res.ResourcesCompat

/**
 * Visual identity of the on-device screens, matching the web panel (web/app/globals.css): Inter, brand red on a
 * graphite header, light surfaces with hairline borders and square-ish corners, uppercase buttons.
 * The screens are built in code, so these helpers keep every screen consistent.
 */
object Ui {
    private var regularFont: Typeface? = null
    private var semiboldFont: Typeface? = null

    fun regular(context: Context): Typeface =
        regularFont ?: (ResourcesCompat.getFont(context, R.font.inter_regular) ?: Typeface.SANS_SERIF).also { regularFont = it }

    fun semibold(context: Context): Typeface =
        semiboldFont ?: (ResourcesCompat.getFont(context, R.font.inter_semibold) ?: Typeface.DEFAULT_BOLD).also { semiboldFont = it }

    fun dp(context: Context, value: Int): Int = (value * context.resources.displayMetrics.density + 0.5f).toInt()
    fun color(context: Context, id: Int): Int = context.getColor(id)

    private fun rounded(fill: Int, radiusDp: Int, context: Context, strokeColor: Int? = null): GradientDrawable =
        GradientDrawable().apply {
            setColor(fill)
            cornerRadius = dp(context, radiusDp).toFloat()
            if (strokeColor != null) setStroke(dp(context, 1), strokeColor)
        }

    private fun ripple(context: Context, content: Drawable): Drawable =
        RippleDrawable(ColorStateList.valueOf(0x22D40D17), content, null)

    // ---- text -------------------------------------------------------------------------------------------------

    fun text(context: Context, value: CharSequence, sizeSp: Float, bold: Boolean = false, muted: Boolean = false) =
        TextView(context).apply {
            text = value
            textSize = sizeSp
            typeface = if (bold) semibold(context) else regular(context)
            setTextColor(color(context, if (muted) R.color.muted else R.color.ink))
            setLineSpacing(0f, 1.15f)
        }

    /** Small uppercase red label with wide letter spacing, like the panel's section eyebrows. */
    fun eyebrow(context: Context, value: String) = TextView(context).apply {
        text = value.uppercase()
        textSize = 11f
        typeface = semibold(context)
        letterSpacing = 0.18f
        setTextColor(color(context, R.color.brand))
    }

    // ---- structure --------------------------------------------------------------------------------------------

    /** Graphite bar with the white logo and a red bottom rule; pads itself for the status bar when drawn edge-to-edge. */
    fun header(context: Context, subtitle: String, trailing: View? = null): View {
        val bar = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            setBackgroundColor(color(context, R.color.night))
            setPadding(dp(context, 18), dp(context, 12), dp(context, 18), dp(context, 12))
        }
        bar.addView(ImageView(context).apply {
            setImageResource(R.drawable.logo_white)
            adjustViewBounds = true
            contentDescription = "Rainha das Sete"
        }, LinearLayout.LayoutParams(dp(context, 66), ViewGroup.LayoutParams.WRAP_CONTENT))
        bar.addView(View(context).apply { setBackgroundColor(0x40FFFFFF) },
            LinearLayout.LayoutParams(dp(context, 1), dp(context, 30)).apply {
                marginStart = dp(context, 12)
                marginEnd = dp(context, 12)
            })
        val titles = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        titles.addView(TextView(context).apply {
            text = "Rainha das Sete"
            textSize = 14f
            typeface = semibold(context)
            setTextColor(0xFFFFFFFF.toInt())
        })
        titles.addView(TextView(context).apply {
            text = subtitle.uppercase()
            textSize = 9f
            letterSpacing = 0.2f
            typeface = regular(context)
            setTextColor(0x99FFFFFF.toInt())
        })
        bar.addView(titles, LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f))
        trailing?.let { bar.addView(it) }

        val wrapper = LinearLayout(context).apply { orientation = LinearLayout.VERTICAL }
        wrapper.addView(bar)
        wrapper.addView(View(context).apply { setBackgroundColor(color(context, R.color.brand)) },
            LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(context, 3)))
        // Android 15 draws apps edge-to-edge: keep the bar below the status bar and the content above the nav bar.
        val basePadding = bar.paddingTop
        wrapper.setOnApplyWindowInsetsListener { _, insets ->
            bar.setPadding(bar.paddingLeft, basePadding + topInset(insets), bar.paddingRight, basePadding)
            insets
        }
        return wrapper
    }

    /** Round-ish icon button for the header bar (white [icon] on the graphite bar). */
    fun headerIconButton(context: Context, icon: Int, description: String, onClick: () -> Unit): View =
        ImageView(context).apply {
            setImageResource(icon)
            contentDescription = description
            val pad = dp(context, 8)
            setPadding(pad, pad, pad, pad)
            background = RippleDrawable(ColorStateList.valueOf(0x33FFFFFF), null, GradientDrawable().apply { shape = GradientDrawable.OVAL; setColor(0xFFFFFFFF.toInt()) })
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }.also { it.layoutParams = LinearLayout.LayoutParams(dp(context, 44), dp(context, 44)) }

    @Suppress("DEPRECATION")
    fun topInset(insets: WindowInsets): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) insets.getInsets(WindowInsets.Type.systemBars()).top
        else insets.systemWindowInsetTop

    @Suppress("DEPRECATION")
    fun bottomInset(insets: WindowInsets): Int =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) insets.getInsets(WindowInsets.Type.systemBars()).bottom
        else insets.systemWindowInsetBottom

    /** Adds [view]'s bottom padding for the navigation bar (only matters when drawn edge-to-edge). */
    fun padForNavigationBar(view: View) {
        val base = view.paddingBottom
        view.setOnApplyWindowInsetsListener { v, insets ->
            v.setPadding(v.paddingLeft, v.paddingTop, v.paddingRight, base + bottomInset(insets))
            insets
        }
    }

    /** White card with a hairline border, the panel's basic container. Optional red eyebrow as its title. */
    fun card(context: Context, title: String? = null): LinearLayout = LinearLayout(context).apply {
        orientation = LinearLayout.VERTICAL
        background = rounded(color(context, R.color.surface), 6, context, color(context, R.color.rule))
        setPadding(dp(context, 16), dp(context, 14), dp(context, 16), dp(context, 14))
        if (title != null) addView(eyebrow(context, title), LinearLayout.LayoutParams(
            ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT
        ).apply { bottomMargin = dp(context, 8) })
    }

    fun spaced(context: Context, topDp: Int = 0, bottomDp: Int = 12) = LinearLayout.LayoutParams(
        ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT
    ).apply {
        topMargin = dp(context, topDp)
        bottomMargin = dp(context, bottomDp)
    }

    /** Yellow notice box (warnings and last error). */
    fun notice(context: Context, value: String) = TextView(context).apply {
        text = value
        textSize = 13f
        typeface = regular(context)
        setTextColor(color(context, R.color.warning))
        background = rounded(color(context, R.color.warning_bg), 4, context, 0xFFF0DFB5.toInt())
        setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
    }

    // ---- controls ---------------------------------------------------------------------------------------------

    enum class Kind { PRIMARY, SECONDARY, GHOST }

    /** Square-ish uppercase button: red (primary), light grey with red text (secondary) or outlined (ghost). */
    fun button(context: Context, label: String, kind: Kind = Kind.SECONDARY, onClick: () -> Unit): Button =
        Button(context).apply {
            text = label.uppercase()
            isAllCaps = false
            textSize = 12f
            letterSpacing = 0.08f
            typeface = semibold(context)
            minHeight = 0
            minimumHeight = dp(context, 44)
            stateListAnimator = null
            val (fill, textColor, stroke) = when (kind) {
                Kind.PRIMARY -> Triple(color(context, R.color.brand), 0xFFFFFFFF.toInt(), null)
                Kind.SECONDARY -> Triple(0xFFEBEDEF.toInt(), color(context, R.color.brand_strong), null)
                Kind.GHOST -> Triple(0x00000000, color(context, R.color.ink), color(context, R.color.rule_strong))
            }
            setTextColor(textColor)
            background = ripple(context, rounded(fill, 4, context, stroke))
            setPadding(dp(context, 14), dp(context, 8), dp(context, 14), dp(context, 8))
            setOnClickListener { onClick() }
            layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
                .apply { topMargin = dp(context, 8) }
        }

    fun checkbox(context: Context, label: String, checked: Boolean) = CheckBox(context).apply {
        text = label
        isChecked = checked
        textSize = 14f
        typeface = regular(context)
        setTextColor(color(context, R.color.ink))
        buttonTintList = ColorStateList.valueOf(color(context, R.color.brand))
    }

    fun editText(context: Context, hintText: String, value: String, multiline: Boolean): EditText = EditText(context).apply {
        hint = hintText
        setText(value)
        textSize = 14f
        typeface = regular(context)
        setTextColor(color(context, R.color.ink))
        setHintTextColor(color(context, R.color.muted))
        background = rounded(0xFFFFFFFF.toInt(), 4, context, color(context, R.color.rule_strong))
        setPadding(dp(context, 12), dp(context, 10), dp(context, 12), dp(context, 10))
        if (multiline) {
            minLines = 2
            maxLines = 6
            gravity = Gravity.TOP
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_FLAG_MULTI_LINE
        } else {
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI
        }
        layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT)
            .apply { bottomMargin = dp(context, 8) }
    }

    /** Clickable row used by the home screen: app icon and name only, with a ripple. */
    fun appRow(context: Context, icon: Drawable?, name: String, onClick: () -> Unit): View {
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = ripple(context, rounded(color(context, R.color.surface), 6, context, color(context, R.color.rule)))
            setPadding(dp(context, 14), dp(context, 10), dp(context, 14), dp(context, 10))
            isClickable = true
            isFocusable = true
            setOnClickListener { onClick() }
        }
        row.addView(ImageView(context).apply { setImageDrawable(icon) }, LinearLayout.LayoutParams(dp(context, 44), dp(context, 44)))
        row.addView(text(context, name, 16f, bold = true),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(context, 14) })
        row.addView(text(context, "›", 24f, muted = true))
        return row
    }

    /** Same card as [appRow], with a checkbox at the end: tapping anywhere on the row toggles it (when enabled). */
    fun appCheckRow(context: Context, icon: Drawable?, name: String, checked: Boolean): Pair<View, CheckBox> {
        val check = CheckBox(context).apply {
            isChecked = checked
            buttonTintList = ColorStateList.valueOf(color(context, R.color.brand))
            isClickable = false
            isFocusable = false
        }
        val row = LinearLayout(context).apply {
            orientation = LinearLayout.HORIZONTAL
            gravity = Gravity.CENTER_VERTICAL
            background = ripple(context, rounded(color(context, R.color.surface), 6, context, color(context, R.color.rule)))
            setPadding(dp(context, 14), dp(context, 8), dp(context, 10), dp(context, 8))
            isClickable = true
            isFocusable = true
            setOnClickListener { if (check.isEnabled) check.toggle() }
        }
        row.addView(ImageView(context).apply { setImageDrawable(icon) }, LinearLayout.LayoutParams(dp(context, 40), dp(context, 40)))
        row.addView(text(context, name, 16f, bold = true),
            LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1f).apply { marginStart = dp(context, 14) })
        row.addView(check)
        return row to check
    }
}
