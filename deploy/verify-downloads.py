"""Compare both public HTTPS downloads with the local release without executing them."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from urllib.request import Request, urlopen
import json

ROOT = Path(__file__).resolve().parent.parent
BASE = 'https://scientificexploration.art/cosmic/'
ARTIFACTS = (
    ('dist_exe/*.exe', 'cosmic-atlas-windows-x64.exe', 'application/octet-stream'),
    ('dist_apk/*.apk', 'cosmic-atlas-android.apk', 'application/vnd.android.package-archive'),
)


def verify(artifact):
    pattern, name, mime = artifact
    file, = ROOT.glob(pattern)
    url = BASE + 'download/' + name
    size = file.stat().st_size
    with file.open('rb') as source:
        local = sha256()
        for chunk in iter(lambda: source.read(1 << 20), b''):
            local.update(chunk)
        source.seek(-32, 2)
        tail = source.read()

    def request(method='GET', extra=None):
        headers = {'User-Agent': 'release-check/1', 'Accept-Encoding': 'identity', 'Cache-Control': 'no-cache'}
        return urlopen(Request(url, method=method, headers={**headers, **(extra or {})}), timeout=90)

    with request('HEAD') as response:
        etag = response.headers['ETag']
        if (response.status != 200 or response.url != url or not etag or
                int(response.headers['Content-Length']) != size or response.headers.get_content_type() != mime or
                response.headers.get_filename() != name or response.headers['Accept-Ranges'] != 'bytes'):
            raise ValueError(f'{name}: unexpected download headers')
    with request(extra={'Range': 'bytes=-32', 'If-Range': etag}) as response:
        if (response.status != 206 or response.headers['Content-Range'] != f'bytes {size - 32}-{size - 1}/{size}' or
                response.read(33) != tail):
            raise ValueError(f'{name}: download resume mismatch')
    with request() as response:
        if response.status != 200 or response.url != url or response.headers['ETag'] != etag:
            raise ValueError(f'{name}: artifact changed during verification')
        digest = sha256()
        received = 0
        for chunk in iter(lambda: response.read(1 << 20), b''):
            received += len(chunk)
            if received > size:
                raise ValueError(f'{name}: response larger than local file')
            digest.update(chunk)
    if received != size or digest.digest() != local.digest():
        raise ValueError(f'{name}: downloaded bytes do not match the local release')
    return {'name': name, 'bytes': received, 'sha256': digest.hexdigest(), 'head': 200, 'range': 206, 'get': 200}


if __name__ == '__main__':
    with ThreadPoolExecutor(max_workers=2) as pool:
        print(json.dumps(list(pool.map(verify, ARTIFACTS)), indent=2))
