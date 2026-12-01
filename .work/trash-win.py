import os
import sys
import pythoncom
from win32com.shell import shell, shellcon

target = sys.argv[1].replace('/', '\\')
print('target:', target, 'exists:', os.path.exists(target))

pythoncom.CoInitialize()
try:
    flags = (
        shellcon.FOF_ALLOWUNDO
        | shellcon.FOF_NOCONFIRMATION
        | shellcon.FOF_NOERRORUI
        | shellcon.FOF_SILENT
        | shellcon.FOF_WANTNUKEWARNING
    )
    # SHFileOperation 需要双 NUL 结尾的路径字符串
    for suffix in ['\x00\x00', '\x00', '']:
        src = target + suffix
        try:
            result, aborted = shell.SHFileOperation(
                (0, shellcon.FO_DELETE, src, None, flags, None)
            )
            print('suffix', repr(suffix), 'result', result, 'aborted', aborted)
            if result == 0:
                break
        except Exception as e:
            print('suffix', repr(suffix), 'error', e)
finally:
    pythoncom.CoUninitialize()

print('after:', os.path.exists(target))
