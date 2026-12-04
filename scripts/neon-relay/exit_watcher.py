"""Preserve a real Windows process exit code independently of the scheduler."""
import ctypes
from ctypes import wintypes
import os
import sys
from pathlib import Path
from relay import lock, now, write


def watch(pid, folder):
    from ctypes import WinDLL
    api=WinDLL("kernel32",use_last_error=True)
    api.OpenProcess.argtypes=[wintypes.DWORD,wintypes.BOOL,wintypes.DWORD]
    api.OpenProcess.restype=wintypes.HANDLE
    api.WaitForSingleObject.argtypes=[wintypes.HANDLE,wintypes.DWORD]
    api.GetExitCodeProcess.argtypes=[wintypes.HANDLE,ctypes.POINTER(wintypes.DWORD)]
    api.CloseHandle.argtypes=[wintypes.HANDLE]
    with lock(folder/"exit-watch.lock"):
        handle=api.OpenProcess(0x100000|0x1000,False,pid)
        if not handle:
            return
        try:
            write(folder/"exit-watch.json",{"watcher":os.getpid(),"pid":pid,"at":now()})
            if api.WaitForSingleObject(handle,0xffffffff)==0:
                code=wintypes.DWORD()
                if api.GetExitCodeProcess(handle,ctypes.byref(code)):
                    write(folder/"exit.json",{"pid":pid,"exit":code.value,"at":now()})
        finally:
            api.CloseHandle(handle)


if __name__=="__main__":
    try:
        watch(int(sys.argv[1]),Path(sys.argv[2]))
    except PermissionError:
        pass
