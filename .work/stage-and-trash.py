"""把 dist_exe/win-unpacked 的内容搬到 ASCII 中转目录，再送入回收站。

Windows 的 SHFileOperation 在本机无法解析含中文的路径，所以先用 os.rename
在同盘内瞬时搬运（不改内容），再对 ASCII 路径调用回收站 API。
"""
import os
import shutil
import sys

SRC = r'D:\RuanJian\宇宙页面\dist_exe\win-unpacked'
STAGE = r'D:\RuanJian\trash-stage\dist_exe\win-unpacked'
LOCKED = 'default_app.asar'


def move_tree(src, dst):
    os.makedirs(dst, exist_ok=True)
    skipped = []
    for name in os.listdir(src):
        s = os.path.join(src, name)
        d = os.path.join(dst, name)
        try:
            os.rename(s, d)
        except OSError:
            if os.path.isdir(s):
                skipped += move_tree(s, d)
                try:
                    os.rmdir(s)
                except OSError:
                    pass
            else:
                skipped.append(s)
    return skipped


if __name__ == '__main__':
    if not os.path.isdir(SRC):
        print('source missing:', SRC)
        sys.exit(0)
    os.makedirs(STAGE, exist_ok=True)
    skipped = move_tree(SRC, STAGE)
    stage_size = sum(
        os.path.getsize(os.path.join(root, f))
        for root, _dirs, files in os.walk(STAGE)
        for f in files
    )
    print('staged MB:', round(stage_size / 1024 / 1024, 1))
    print('skipped:', [os.path.relpath(p, SRC) for p in skipped])
    print('remaining in source:')
    for root, dirs, files in os.walk(SRC):
        for f in files:
            print('  ', os.path.relpath(os.path.join(root, f), SRC))
