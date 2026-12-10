from datetime import datetime, timezone
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import parse_qs, urlsplit
from urllib.request import Request, urlopen
import json
import time

ROOT = Path(__file__).resolve().parent
CAMERAS = {camera['id']: camera for camera in json.loads((ROOT / 'cameras.json').read_text())}
ALLOWED_HOSTS = {'webcams.nyctmc.org', 'cctv.travelmidwest.com', 
                 'tdcctv.data.one.gov.hk', 'weathercam.digitraffic.fi',
                 's3-eu-west-1.amazonaws.com', 'trafficnz.info', 'www.vegagerdin.is'}
CACHE = {}
LOCKS = {camera_id: Lock() for camera_id in CAMERAS}
MAX_BYTES = 4 * 1024 * 1024


def camera_frame(camera_id):
    camera = CAMERAS[camera_id]
    
    with LOCKS[camera_id]:
        cached = CACHE.get(camera_id)
        if cached and time.monotonic() - cached['checked'] < camera['refreshSeconds']:
            if 'error' in cached:
                raise ValueError(cached['error'])
            return cached
        try:
            url = camera['imageUrl']
            parts = urlsplit(url)
            if parts.scheme != 'https' or parts.hostname not in ALLOWED_HOSTS:
                raise ValueError('Camera host is not on the allowlist')
            request = Request(url, headers={'User-Agent': 'MeanwhileOnEarth-ClassPrototype/1.0'})
            with urlopen(request, timeout=8) as response:
                if urlsplit(response.geturl()).hostname not in ALLOWED_HOSTS:
                    raise ValueError('Unexpected camera redirect')
                content_type = response.headers.get_content_type()
                if content_type not in ('image/jpeg', 'image/png'):
                    raise ValueError('Camera did not return a supported image')
                data = response.read(MAX_BYTES + 1)
                if len(data) > MAX_BYTES:
                    raise ValueError('Camera image is too large')
                if not (data.startswith(b'\xff\xd8\xff') or data.startswith(b'\x89PNG\r\n\x1a\n')):
                    raise ValueError('Invalid camera image')
            cached = {'data': data, 'type': content_type, 'checked': time.monotonic(),
                      'retrieved': datetime.now(timezone.utc).isoformat()}
            CACHE[camera_id] = cached
            return cached
        except Exception:
            
            CACHE[camera_id] = {'checked': time.monotonic(), 'error': 'Camera unavailable'}
            raise


class Handler(SimpleHTTPRequestHandler):
    def do_GET(self):
        route = urlsplit(self.path)
        if route.path != '/api/frame':
            return super().do_GET()
        camera_id = parse_qs(route.query).get('id', [''])[0]
        if camera_id not in CAMERAS:
            self.send_error(404, 'Unknown camera')
            return
        try:
            frame = camera_frame(camera_id)
        except Exception:
            self.send_error(502, 'Camera unavailable; the site will retry')
            return
        self.send_response(200)
        self.send_header('Content-Type', frame['type'])
        self.send_header('Content-Length', str(len(frame['data'])))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Retrieved-At', frame['retrieved'])
        self.end_headers()
        try:
            self.wfile.write(frame['data'])
        except (BrokenPipeError, ConnectionResetError):
            pass  

    def log_message(self, format, *args):
        pass  


if __name__ == '__main__':
    server = ThreadingHTTPServer(('127.0.0.1', 8000), partial(Handler, directory=str(ROOT)))
    print('Meanwhile, on Earth: http://127.0.0.1:8000', flush=True)
    print('Public camera snapshots • Control+C to stop', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
