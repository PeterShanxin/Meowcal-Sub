"""Locate the two fixture colors on the physical desktop, without saving any pixels."""
import ctypes
from ctypes import wintypes as w
import json
import sys
import time

user = ctypes.WinDLL("user32", use_last_error=True)
gdi = ctypes.WinDLL("gdi32", use_last_error=True)
user.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4))
user.SetWindowPos.argtypes = [w.HWND, w.HWND, ctypes.c_int, ctypes.c_int,
                              ctypes.c_int, ctypes.c_int, w.UINT]
user.GetWindowRect.argtypes = [w.HWND, ctypes.POINTER(w.RECT)]
user.ReleaseDC.argtypes = [w.HWND, w.HDC]
user.GetDC.restype = w.HDC
gdi.GetPixel.argtypes = [w.HDC, ctypes.c_int, ctypes.c_int]
gdi.GetPixel.restype = w.DWORD
callback = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)


def window(pid):
    matches = []
    @callback
    def collect(hwnd, _):
        owner = w.DWORD()
        user.GetWindowThreadProcessId(hwnd, ctypes.byref(owner))
        title = ctypes.create_unicode_buffer(256)
        user.GetWindowTextW(hwnd, title, len(title))
        if owner.value == pid and user.IsWindowVisible(hwnd) and title.value.startswith("Subtitle reader fixture"):
            matches.append(hwnd)
        return True
    user.EnumWindows(collect, 0)
    if len(matches) != 1:
        raise RuntimeError("Cannot identify fixture window by owner and title")
    return matches[0]


def locate(pid):
    hwnd = window(pid)
    # TOPMOST, without resizing or moving any other application.
    if not user.SetWindowPos(hwnd, -1, 0, 0, 0, 0, 0x43):
        raise ctypes.WinError(ctypes.get_last_error())
    box = w.RECT()
    user.GetWindowRect(hwnd, ctypes.byref(box))
    teal = 26 | 192 << 8 | 164 << 16
    pink = 202 | 74 << 8 | 141 << 16
    dc = user.GetDC(None)
    try:
        for attempt in range(3):
            time.sleep(.15)
            for x in range(box.left+16, box.left+112, 8):
                for y in range(box.top+420, box.top+800, 32):
                    if gdi.GetPixel(dc,x,y) != teal:
                        continue
                    left, top = x, y
                    while left > x-20 and gdi.GetPixel(dc,left-1,y) == teal:
                        left -= 1
                    while top > y-100 and gdi.GetPixel(dc,x,top-1) == teal:
                        top -= 1
                    if gdi.GetPixel(dc,left+953,top+48) == pink:
                        return dict(x=left,y=top,width=960,height=96)
        raise RuntimeError("Player colors are not visible on the physical desktop")
    finally:
        user.ReleaseDC(None,dc)


if __name__ == "__main__":
    print(json.dumps(locate(int(sys.argv[1]))))
