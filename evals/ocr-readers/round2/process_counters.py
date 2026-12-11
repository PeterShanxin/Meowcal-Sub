"""Read all Windows process CPU counters from one PDH snapshot."""
import ctypes as C
from ctypes import wintypes as W


class RawCounter(C.Structure):
    _fields_ = [("status", W.DWORD), ("timestamp", W.FILETIME), ("value", C.c_longlong),
                ("second", C.c_longlong), ("multi", W.DWORD)]


class CounterItem(C.Structure):
    _fields_ = [("name", W.LPWSTR), ("raw", RawCounter)]


def checked(status):
    if status:
        raise OSError(f"Windows performance counter error 0x{status & 0xffffffff:08x}")


class ProcessCounters:
    def __init__(self):
        self.pdh = C.WinDLL("pdh")
        self.query = W.HANDLE()
        checked(self.pdh.PdhOpenQueryW(None, 0, C.byref(self.query)))
        self.handles = []
        for counter in ("ID Process", "Creating Process ID", "% Processor Time"):
            handle = W.HANDLE()
            path = "\\Process(*)\\"+counter
            checked(self.pdh.PdhAddEnglishCounterW(self.query, path, 0, C.byref(handle)))
            self.handles.append(handle)

    def values(self, handle):
        size, count = W.DWORD(), W.DWORD()
        args = (handle, C.byref(size), C.byref(count))
        status = self.pdh.PdhGetRawCounterArrayW(*args, None)
        if status & 0xffffffff != 0x800007D2:  # PDH_MORE_DATA
            checked(status)
        buffer = C.create_string_buffer(size.value)
        checked(self.pdh.PdhGetRawCounterArrayW(*args, buffer))
        values = C.cast(buffer, C.POINTER(CounterItem))
        return [(values[i].name, values[i].raw.value) for i in range(count.value)]

    def snapshot(self):
        checked(self.pdh.PdhCollectQueryData(self.query))
        pids, parents, times = (self.values(h) for h in self.handles)
        entries = {}
        for (name,pid),(parent_name,ppid),(time_name,ticks) in zip(pids,parents,times,strict=True):
            if name != parent_name or name != time_name:
                raise ValueError("Process counters are out of sync")
            if pid and name != "_Total":
                entries[pid] = (name.split("#")[0].lower().removesuffix(".exe"),ppid,ticks/10_000_000)
        return entries

    def close(self):
        checked(self.pdh.PdhCloseQuery(self.query))
