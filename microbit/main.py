# =============================================================
# RetroTetris — micro:bit firmware (MicroPython)
#
# Outbound (micro:bit -> PC, USB serial @115200):
#   "P\n"  on shake gesture (pause toggle)
#
# Inbound  (PC -> micro:bit, USB serial @115200):
#   "R\n"  row-clear beep
#   "W\n"  win jingle
#   "L\n"  lose jingle
#   "T\n"  theme-change chime
#
# Flash:  python.microbit.org  (or the Mu editor)
#         -> paste this file -> "Send to micro:bit"
# Speaker: micro:bit v2 has a built-in speaker.
#          On v1, attach a buzzer or headphones across pin 0 + GND.
# =============================================================

from microbit import *
import music

uart.init(baudrate=115200)

display.show(Image.HEART)

ROW_BEEP    = ['c5:1', 'e5:1']
WIN_TUNE    = ['c5:2', 'e5:2', 'g5:2', 'c6:4']
LOSE_TUNE   = ['g4:2', 'e4:2', 'c4:4']
THEME_CHIME = ['e5:1', 'g5:1', 'c6:2']

last_shake_ms = 0
icon_until_ms = 0


def flash_icon(img, ms=600):
    global icon_until_ms
    display.show(img)
    icon_until_ms = running_time() + ms


def handle_byte(c):
    if c == 'R':
        music.play(ROW_BEEP, wait=False)
        flash_icon(Image.YES, 250)
    elif c == 'W':
        music.play(WIN_TUNE, wait=False)
        flash_icon(Image.HAPPY, 1500)
    elif c == 'L':
        music.play(LOSE_TUNE, wait=False)
        flash_icon(Image.SAD, 1500)
    elif c == 'T':
        music.play(THEME_CHIME, wait=False)
        flash_icon(Image.DIAMOND, 600)


while True:
    # ----- Outbound: shake -> pause -----
    if accelerometer.was_gesture('shake'):
        now = running_time()
        if now - last_shake_ms > 700:        # debounce
            last_shake_ms = now
            uart.write(b'P\n')
            flash_icon(Image.ARROW_W, 300)

    # ----- Inbound: PC commands -----
    if uart.any():
        try:
            raw = uart.read()
            if raw:
                try:
                    text = raw.decode('utf-8')
                except Exception:
                    text = ''.join(chr(b) for b in raw)
                for ch in text:
                    if ch in 'RWLT':
                        handle_byte(ch)
        except Exception:
            pass

    # ----- Reset icon after timeout -----
    if icon_until_ms and running_time() > icon_until_ms:
        display.show(Image.HEART)
        icon_until_ms = 0

    sleep(20)
