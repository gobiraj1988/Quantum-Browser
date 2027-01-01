package com.quantum.browser.ui

import android.annotation.SuppressLint
import android.content.Context
import android.view.MotionEvent
import android.view.ViewConfiguration
import android.widget.LinearLayout
import kotlin.math.abs

/**
 * A bar that still lets its buttons be tapped, but turns a clear sideways swipe across it into
 * [onSwipe]: +1 for a swipe to the left (next tab), -1 for a swipe to the right (previous tab).
 * Swipes happen on the browser's own bars, so they never fight page scrolling or Android's
 * back gesture at the screen edges.
 */
@SuppressLint("ViewConstructor")
class SwipeBar(context: Context, private val onSwipe: (Int) -> Unit) : LinearLayout(context) {

    private val slop = ViewConfiguration.get(context).scaledTouchSlop
    private var downX = 0f
    private var downY = 0f
    private var swiping = false

    override fun onInterceptTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { downX = e.x; downY = e.y; swiping = false }
            MotionEvent.ACTION_MOVE -> {
                val dx = e.x - downX
                val dy = e.y - downY
                if (!swiping && abs(dx) > slop * 3 && abs(dx) > abs(dy) * 2) swiping = true
            }
        }
        return swiping
    }

    @SuppressLint("ClickableViewAccessibility")
    override fun onTouchEvent(e: MotionEvent): Boolean {
        when (e.actionMasked) {
            MotionEvent.ACTION_DOWN -> { downX = e.x; downY = e.y; swiping = false; return true }
            MotionEvent.ACTION_MOVE -> {
                val dx = e.x - downX
                if (!swiping && abs(dx) > slop * 3 && abs(dx) > abs(e.y - downY) * 2) swiping = true
                return true
            }
            MotionEvent.ACTION_UP -> {
                val dx = e.x - downX
                if (swiping && abs(dx) > width / 6f) onSwipe(if (dx < 0) 1 else -1)
                swiping = false
                return true
            }
            MotionEvent.ACTION_CANCEL -> { swiping = false; return true }
        }
        return super.onTouchEvent(e)
    }
}
