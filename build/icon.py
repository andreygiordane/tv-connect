# gera o ícone (.ico e .svg) do TV Connect, sem dependências
import struct, sys, zlib

def pixel(x, y):  # coordenadas em um quadro 24x24
    def inside(r=5):
        dx, dy = max(r - x, x - (24 - r), 0), max(r - y, y - (24 - r), 0)
        return dx * dx + dy * dy <= r * r
    if not inside():
        return (0, 0, 0, 0)
    if 9 <= x <= 17 and abs(y - 12) <= 5 * (17 - x) / 8:
        return (255, 255, 255, 255)
    return (11, 93, 87, 255)

def png(n):
    rows = b''.join(b'\0' + b''.join(bytes(pixel((i + .5) * 24 / n, (j + .5) * 24 / n)) for i in range(n)) for j in range(n))
    chunk = lambda t, d: struct.pack('>I', len(d)) + t + d + struct.pack('>I', zlib.crc32(t + d))
    return b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', n, n, 8, 6, 0, 0, 0)) + chunk(b'IDAT', zlib.compress(rows)) + chunk(b'IEND', b'')

sizes = [16, 32, 48, 256]
images = [png(n) for n in sizes]
offset, entries = 6 + 16 * len(sizes), b''
for n, data in zip(sizes, images):
    entries += struct.pack('<BBBBHHII', n % 256, n % 256, 0, 0, 1, 32, len(data), offset)
    offset += len(data)
open(sys.argv[1] + '/icon.ico', 'wb').write(struct.pack('<HHH', 0, 1, len(sizes)) + entries + b''.join(images))
open(sys.argv[1] + '/tvconnect.svg', 'w').write('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="5" fill="#0b5d57"/><path d="M9 7v10l8-5z" fill="#fff"/></svg>')
