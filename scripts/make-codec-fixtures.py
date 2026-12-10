"""Тестовые данные для декодеров сжатого DICOM (src/viewer/codecs).

1) testdata/codecs/  — свои синтетические кадры (без данных людей), сжатые независимыми
   кодерами: RLE (pydicom), JPEG-LS (CharLS через pyjpegls), JPEG 2000 (OpenJPEG через
   pylibjpeg-openjpeg) и JPEG Lossless (простой кодер ниже, процесс 14, SV1).
   Рядом *.json с точными значениями-эталоном — тесты сравнивают с ними.
2) <ref-dir>/        — внешний эталон: тестовые файлы pydicom (не коммитим), раскодированные
   самим pydicom. Тесты берут их из JAWVIEW_CODEC_REF, если папка есть.

    uv venv .venv && uv pip install pydicom numpy pylibjpeg pylibjpeg-openjpeg pylibjpeg-libjpeg pyjpegls
    python scripts/make-codec-fixtures.py testdata/codecs D:/tish-samples/codec-ref
"""
import heapq
import json
import struct
import sys
from pathlib import Path

import numpy as np
import pydicom
from pydicom.dataset import Dataset, FileMetaDataset
from pydicom.encaps import encapsulate
from pydicom.uid import (
    ExplicitVRLittleEndian, JPEG2000, JPEG2000Lossless, JPEGBaseline8Bit, JPEGExtended12Bit, JPEGLSLossless, JPEGLSNearLossless,
    JPEGLosslessSV1, RLELossless, generate_uid,
)

OUT = Path(sys.argv[1] if len(sys.argv) > 1 else 'testdata/codecs')
REF = Path(sys.argv[2]) if len(sys.argv) > 2 else None


def phantom(rows, cols, frames, signed, bits, seed=1):
    """КТ-подобные срезы: воздух, мягкие ткани, кость, «зубы», шум. Значения — хранимые (до rescale)."""
    rng = np.random.default_rng(seed)
    y, x = np.mgrid[0:rows, 0:cols]
    out = []
    for f in range(frames):
        cx, cy = cols / 2 + f, rows / 2
        r = np.hypot((x - cx) / (cols * 0.42), (y - cy) / (rows * 0.36))
        v = np.where(r < 1, 1040, 0).astype(np.int32)  # мягкие ткани (HU 40 при intercept −1000)
        ring = (np.abs(np.hypot(x - cx, y - cy + rows * 0.1) - rows * 0.25) < rows * 0.05) & (y < cy + rows * 0.1)
        v[ring] = 2200
        for t in range(8):
            a = -1.2 + t * 2.4 / 7
            tx, ty = cx + np.sin(a) * rows * 0.25, cy - rows * 0.1 - np.cos(a) * rows * 0.25
            v[np.hypot(x - tx, y - ty) < rows * 0.04] = 3400 + 300 * (t % 2)
        v[(np.abs(x - cx - 5) < 2) & (np.abs(y - cy) < 3)] = 4000  # «металл»
        v = v + rng.normal(0, 18, v.shape).round().astype(np.int32)
        if signed:
            v = v - 1024
        lo, hi = (-(1 << (bits - 1)), (1 << (bits - 1)) - 1) if signed else (0, (1 << bits) - 1)
        out.append(np.clip(v, lo, hi))
    a = np.stack(out)
    return a.astype(np.int16 if signed else np.uint16) if bits > 8 else a.astype(np.uint8)


# ---------- JPEG Lossless (процесс 14, предиктор 1) — минимальный кодер для фикстур ----------
def huff_lengths(freq):
    """Длины кодов Хаффмана (≤ 16) по частотам 17 категорий"""
    items = [(f, i) for i, f in enumerate(freq) if f > 0]
    if len(items) == 1:
        return {items[0][1]: 1}
    heap = [(f, [i]) for f, i in items]
    heapq.heapify(heap)
    depth = {i: 0 for _, i in items}
    while len(heap) > 1:
        f1, a = heapq.heappop(heap)
        f2, b = heapq.heappop(heap)
        for i in a + b:
            depth[i] += 1
        heapq.heappush(heap, (f1 + f2, a + b))
    assert max(depth.values()) <= 16, 'код длиннее 16 бит'
    return depth


def jpeg_lossless(img, bits):
    rows, cols = img.shape
    v = img.astype(np.int64) & ((1 << bits) - 1)  # хранимые биты (знаковые — дополнительный код)
    pred = np.empty_like(v)
    pred[0, 0] = 1 << (bits - 1)
    pred[0, 1:] = v[0, :-1]
    pred[1:, 0] = v[:-1, 0]
    pred[1:, 1:] = v[1:, :-1]
    diff = (v - pred) % 65536
    diff = np.where(diff >= 32768, diff - 65536, diff)  # по модулю 2^16 (T.81 H.1.2.1)
    cat = np.where(diff == 0, 0, np.floor(np.log2(np.abs(diff) + 0.5)).astype(np.int64) + 1)
    cat = np.minimum(cat, 16)
    freq = np.bincount(cat.ravel(), minlength=17)
    lens = huff_lengths(list(freq))
    # канонические коды (как в JPEG: по длине, затем по символу)
    syms = sorted(lens, key=lambda s: (lens[s], s))
    code, prev_len, codes = 0, 0, {}
    counts = [0] * 16
    for s in syms:
        L = lens[s]
        code <<= (L - prev_len)
        codes[s] = (code, L)
        code += 1
        prev_len = L
        counts[L - 1] += 1
    out = bytearray(b'\xff\xd8')
    # SOF3
    out += b'\xff\xc3' + (11).to_bytes(2, 'big') + bytes([bits]) + rows.to_bytes(2, 'big') + cols.to_bytes(2, 'big') + b'\x01\x01\x11\x00'
    # DHT
    dht = bytes([0x00]) + bytes(counts) + bytes(syms)
    out += b'\xff\xc4' + (len(dht) + 2).to_bytes(2, 'big') + dht
    # SOS: Ss = 1 (предиктор 1), Se = 0, Ah/Al = 0
    out += b'\xff\xda' + (8).to_bytes(2, 'big') + b'\x01\x01\x00\x01\x00\x00'
    acc, n = 0, 0
    body = bytearray()

    def put(val, length):
        nonlocal acc, n
        acc = (acc << length) | (val & ((1 << length) - 1))
        n += length
        while n >= 8:
            n -= 8
            b = (acc >> n) & 0xff
            body.append(b)
            if b == 0xff:
                body.append(0)
        acc &= (1 << n) - 1 if n else 0

    for d, c in zip(diff.ravel().tolist(), cat.ravel().tolist()):
        cd, L = codes[c]
        put(cd, L)
        if 0 < c < 16:
            put(d if d >= 0 else d + (1 << c) - 1, c)
    if n:
        put((1 << (8 - n)) - 1, 8 - n)
    out += body + b'\xff\xd9'
    return bytes(out)


# ---------- JPEG с потерями (последовательный DCT, Хаффман) — свой кодер для 12 бит ----------
# Pillow/libjpeg-turbo 12 бит не пишут, поэтому кодер свой; эталон — то, что раскодирует
# независимый libjpeg (pylibjpeg-libjpeg через pydicom). 8 бит — кодирует сам Pillow.
ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
      28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
      54, 47, 55, 62, 63]
LUMA_Q = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29,
          51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121,
          120, 101, 72, 92, 95, 98, 112, 100, 103, 99]


def huff_table(freq):
    """Канонический код без кода из одних единиц (T.81 C): лишний символ 256 занимает его"""
    freq = dict(freq)
    freq[256] = 1
    lens = huff_lengths([freq.get(i, 0) for i in range(257)])
    # заглушка должна получить самый длинный код: меняемся длинами с самым длинным символом
    # (набор длин тот же — код остаётся префиксным)
    longest = max(lens, key=lambda x: (lens[x], x))
    lens[256], lens[longest] = lens[longest], lens[256]
    syms = sorted(lens, key=lambda x: (lens[x], x))
    code, prev, codes, counts = 0, 0, {}, [0] * 16
    for x in syms:
        L = lens[x]
        code <<= L - prev
        codes[x] = (code, L)
        code += 1
        prev = L
        counts[L - 1] += 1
    counts[lens[256] - 1] -= 1
    return codes, counts, [x for x in syms if x != 256]


IDEAL = []  # точное (float64) обратное DCT тех же коэффициентов — эталон «без округлений декодера»


def jpeg_dct(img, bits, qscale=1.0, restart=0, pq=0):
    rows, cols = img.shape
    v = img.astype(np.float64) - (1 << (bits - 1))
    H, W = -(-rows // 8) * 8, -(-cols // 8) * 8
    pad = np.pad(v, ((0, H - rows), (0, W - cols)), mode='edge')  # края — повтор, как делают кодеры
    q = np.maximum(1, np.round(np.array(LUMA_Q, dtype=np.float64) * qscale * (16 if bits > 8 else 1))).astype(np.int64)
    if not pq:
        q = np.minimum(q, 255)
    k = np.arange(8)
    C = np.sqrt(2 / 8) * np.cos((2 * k[None, :] + 1) * k[:, None] * np.pi / 16)
    C[0] /= np.sqrt(2)
    blocks = []
    rec = np.zeros((H, W))
    for by in range(0, H, 8):
        for bx in range(0, W, 8):
            F = C @ pad[by:by + 8, bx:bx + 8] @ C.T
            qf = np.round(F.ravel() / q).astype(np.int64)
            blocks.append(qf[ZZ])
            rec[by:by + 8, bx:bx + 8] = C.T @ (qf * q).reshape(8, 8) @ C
    IDEAL.append(np.clip(np.floor(rec[:rows, :cols] + 0.5) + (1 << (bits - 1)), 0, (1 << bits) - 1).astype(np.int64))
    cat = lambda x: 0 if x == 0 else int(abs(x)).bit_length()
    # символы: DC — категории разностей, AC — (пробег, длина)
    syms, pred = [], 0
    for i, b in enumerate(blocks):
        if restart and i % restart == 0:
            pred = 0
        d = int(b[0]) - pred
        pred = int(b[0])
        ac, run = [], 0
        for x in b[1:]:
            x = int(x)
            if x == 0:
                run += 1
                continue
            while run > 15:
                ac.append((0xF0, 0, 0))
                run -= 16
            ac.append(((run << 4) | cat(x), x, cat(x)))
            run = 0
        if run:
            ac.append((0x00, 0, 0))
        syms.append(((cat(d), d), ac))
    dcf, acf = {}, {}
    for (c, _), ac in syms:
        dcf[c] = dcf.get(c, 0) + 1
        for s_, _, _ in ac:
            acf[s_] = acf.get(s_, 0) + 1
    dcc, dcn, dcv = huff_table(dcf)
    acc, acn, acv = huff_table(acf)
    out = bytearray(b'\xff\xd8')
    qt = bytes([(pq << 4) | 0]) + b''.join(int(q[z]).to_bytes(2 if pq else 1, 'big') for z in ZZ)
    out += b'\xff\xdb' + (len(qt) + 2).to_bytes(2, 'big') + qt
    sof = 0xC0 if bits == 8 and not pq else 0xC1
    out += bytes([0xFF, sof]) + (11).to_bytes(2, 'big') + bytes([bits]) + rows.to_bytes(2, 'big') + cols.to_bytes(2, 'big') + b'\x01\x01\x11\x00'
    for tc, n, vals in ((0x00, dcn, dcv), (0x10, acn, acv)):
        t = bytes([tc]) + bytes(n) + bytes(vals)
        out += b'\xff\xc4' + (len(t) + 2).to_bytes(2, 'big') + t
    if restart:
        out += b'\xff\xdd\x00\x04' + restart.to_bytes(2, 'big')
    out += b'\xff\xda' + (8).to_bytes(2, 'big') + b'\x01\x01\x00\x00\x3f\x00'
    acc_bits, nb, body = 0, 0, bytearray()

    def put(val, length):
        nonlocal acc_bits, nb
        acc_bits = (acc_bits << length) | (val & ((1 << length) - 1))
        nb += length
        while nb >= 8:
            nb -= 8
            byte = (acc_bits >> nb) & 0xFF
            body.append(byte)
            if byte == 0xFF:
                body.append(0)
        acc_bits &= (1 << nb) - 1 if nb else 0

    def flush():
        if nb:
            put((1 << (8 - nb)) - 1, 8 - nb)

    for i, ((c, d), ac) in enumerate(syms):
        if restart and i and i % restart == 0:
            flush()
            body.extend([0xFF, 0xD0 + (i // restart - 1) % 8])
        put(*dcc[c])
        if c:
            put(d if d >= 0 else d + (1 << c) - 1, c)
        for s_, x, n in ac:
            put(*acc[s_])
            if n:
                put(x if x >= 0 else x + (1 << n) - 1, n)
    flush()
    return bytes(out + body + b'\xff\xd9')


def jpeg_pillow(img, quality=85, restart=0):
    import io
    from PIL import Image
    buf = io.BytesIO()
    opts = {'quality': quality}
    if restart:
        opts['restart_marker_blocks'] = restart
    Image.fromarray(img.astype(np.uint8), 'L').save(buf, 'JPEG', **opts)
    return buf.getvalue()


# ---------- JPEG-LS с рестартами и с сегментом LSE (CharLS их не пишет — собираем сами) ----------
def jls_encode(frame, bits, near=0):
    import _CharLS  # из пакета pyjpegls
    raw = frame.astype('<u2' if bits > 8 else 'u1').tobytes()
    return bytes(_CharLS._encode(raw + bytes(8192), near, 0, frame.shape[0], frame.shape[1], 1, bits))


def jls_parts(stream):
    """(всё до SOS, сам SOS, сжатые данные)"""
    p = 2
    while True:
        m, L = struct.unpack('>HH', stream[p:p + 4])
        if m == 0xFFDA:
            return stream[:p], stream[p:p + 2 + L], stream[p + 2 + L:stream.rindex(bytes([0xFF, 0xD9]))]
        p += 2 + L


def jls_with_restart(frame, bits, R, dri_len=4):
    """Интервал рестарта = R строк. Полосы кодируются независимо: на рестарте контексты и
    «предыдущая строка» сбрасываются, поэтому склейка через RSTm даёт корректный поток."""
    head, sos, _ = jls_parts(jls_encode(frame, bits))
    body = b''
    for i in range(0, frame.shape[0], R):
        if i:
            body += bytes([0xFF, 0xD0 + (i // R - 1) % 8])
        body += jls_parts(jls_encode(frame[i:i + R], bits))[2]
    ri = struct.pack('>I', R)[4 - (dri_len - 2):]
    return head + bytes([0xFF, 0xDD]) + struct.pack('>H', dri_len) + ri + sos + body + bytes([0xFF, 0xD9])


def jls_with_lse(frame, bits, frame_p):  # bits = 12
    """Сегмент LSE с MAXVAL = 2^bits − 1 при заголовке кадра P = frame_p: без чтения LSE
    декодер возьмёт другой диапазон и ошибётся"""
    head, sos, data = jls_parts(jls_encode(frame, bits))
    head = bytearray(head)
    i = bytes(head).index(bytes([0xFF, 0xF7]))
    head[i + 4] = frame_p
    # пороги — значения по умолчанию для MAXVAL = 4095 (T.87, C.2.4.1.1.1)
    lse = bytes([0xFF, 0xF8, 0x00, 0x0D, 0x01]) + struct.pack('>HHHHH', (1 << bits) - 1, 18, 67, 276, 64)
    return bytes(head) + lse + sos + data + bytes([0xFF, 0xD9])


def make_ds(arr, signed, bits, ts, pixel_bytes, frames):
    ds = Dataset()
    ds.file_meta = FileMetaDataset()
    ds.file_meta.TransferSyntaxUID = ts
    ds.file_meta.MediaStorageSOPClassUID = '1.2.840.10008.5.1.4.1.1.2'
    ds.file_meta.MediaStorageSOPInstanceUID = generate_uid()
    ds.SOPClassUID = ds.file_meta.MediaStorageSOPClassUID
    ds.SOPInstanceUID = ds.file_meta.MediaStorageSOPInstanceUID
    ds.Modality = 'CT'
    ds.PatientName = 'Synthetic^Phantom'
    ds.Rows, ds.Columns = arr.shape[-2:]
    ds.SamplesPerPixel = 1
    ds.PhotometricInterpretation = 'MONOCHROME2'
    ds.BitsAllocated = 16 if bits > 8 else 8
    ds.BitsStored = bits
    ds.HighBit = bits - 1
    ds.PixelRepresentation = 1 if signed else 0
    ds.RescaleIntercept = 0 if signed else -1024
    ds.RescaleSlope = 1
    ds.PixelSpacing = [0.3, 0.3]
    ds.SliceThickness = 0.3
    ds.ImageOrientationPatient = [1, 0, 0, 0, 1, 0]
    ds.ImagePositionPatient = [0, 0, 0]
    if frames > 1:
        ds.NumberOfFrames = frames
    ds.PixelData = pixel_bytes
    if ts != ExplicitVRLittleEndian:
        ds['PixelData'].VR = 'OB'
    ds['PixelData'].is_undefined_length = ts != ExplicitVRLittleEndian
    return ds


def stored_values(arr):
    """Ожидаемые значения после чтения: хранимые отсчёты + rescale (как в DicomFile.frame)"""
    return arr.astype(np.int64)


def write_case(name, arr, signed, bits, ts, encode, frames):
    raw = arr.tobytes()
    IDEAL.clear()
    base = make_ds(arr, signed, bits, ExplicitVRLittleEndian, raw, frames)
    if ts == ExplicitVRLittleEndian:
        ds = base
    elif ts == JPEGLosslessSV1:
        ds = make_ds(arr, signed, bits, ts, encapsulate([jpeg_lossless(f, bits) for f in arr.reshape(-1, *arr.shape[-2:])]), frames)
    elif callable(encode):
        stored = arr.view(np.uint16) if arr.dtype == np.int16 else arr
        ds = make_ds(arr, signed, bits, ts, encapsulate([encode(f) for f in stored.reshape(-1, *arr.shape[-2:])]), frames)
    else:
        ds = base
        ds.compress(ts, **encode)
    path = OUT / f'{name}.dcm'
    ds.save_as(path, enforce_file_format=True)
    # проверка независимым декодером: pydicom читает то же, что мы записали
    back = pydicom.dcmread(path).pixel_array.reshape(arr.shape)
    exact = ts not in (JPEGLSNearLossless, JPEG2000, JPEGBaseline8Bit, JPEGExtended12Bit)
    if exact:
        assert np.array_equal(back, arr), f'{name}: pydicom читает не то, что записано'
    intercept = 0 if signed else -1024
    ref = (back.astype(np.int64) + intercept) if not exact else (arr.astype(np.int64) + intercept)
    meta = {
        'file': path.name, 'transferSyntax': str(ts), 'rows': int(arr.shape[-2]), 'cols': int(arr.shape[-1]),
        'frames': frames, 'exact': exact,
        # эталон: значения после rescale, как их отдаёт DicomFile.frame (int16)
        'values': np.clip(ref, -32768, 32767).ravel().tolist(),
        # для «с потерями» — какой ошибки ждать относительно исходника
        'maxError': int(np.abs(back.astype(np.int64) - arr.astype(np.int64)).max()) if not exact else 0,
    }
    if ts in (JPEGBaseline8Bit, JPEGExtended12Bit):
        # обратное DCT не обязано совпадать до единицы: целочисленное IDCT libjpeg на 12 битах
        # расходится с точным до 2. Поэтому: допуск к libjpeg + точное совпадение с идеальным IDCT
        meta['tolerance'] = 2 if bits > 8 else 1
        if IDEAL:
            meta['ideal'] = (np.stack(IDEAL).astype(np.int64) + intercept).ravel().tolist()
    (OUT / f'{name}.json').write_text(json.dumps(meta))
    print(name, path.stat().st_size, 'bytes', 'maxErr', meta['maxError'])


OUT.mkdir(parents=True, exist_ok=True)
s16 = phantom(48, 40, 1, True, 16)
s16m = phantom(32, 36, 3, True, 16, seed=2)
u12 = phantom(40, 44, 1, False, 12, seed=3)
u8 = phantom(30, 34, 1, False, 8, seed=4)

write_case('rle-s16', s16, True, 16, RLELossless, {}, 1)
write_case('jls-s16', s16, True, 16, JPEGLSLossless, {}, 1)
write_case('jls-u12', u12, False, 12, JPEGLSLossless, {}, 1)
write_case('jls-u8', u8, False, 8, JPEGLSLossless, {}, 1)
write_case('jls-s16-multi', s16m, True, 16, JPEGLSLossless, {}, 3)
write_case('jlsnear-u12', u12, False, 12, JPEGLSNearLossless, {'jls_error': 3}, 1)
write_case('j2k-s16', s16, True, 16, JPEG2000Lossless, {}, 1)
write_case('j2k-u12', u12, False, 12, JPEG2000Lossless, {}, 1)
write_case('j2k-s16-multi', s16m, True, 16, JPEG2000Lossless, {}, 3)
write_case('j2klossy-u12', u12, False, 12, JPEG2000, {'j2k_cr': [20]}, 1)
write_case('jll-s16', s16, True, 16, JPEGLosslessSV1, {}, 1)
write_case('jll-u12', u12, False, 12, JPEGLosslessSV1, {}, 1)
write_case('jll-s16-multi', s16m, True, 16, JPEGLosslessSV1, {}, 3)

# рестарты: полосы по 1 и 3 строки, рядом постоянные полосы (короткие интервалы) и шумные
rst = u12.copy()
rst[3:6] = 1500
rst[9:10] = 700
write_case('jls-rst1-u12', rst, False, 12, JPEGLSLossless, lambda f: jls_with_restart(f, 12, 1), 1)
write_case('jls-rst3-s16', s16, True, 16, JPEGLSLossless, lambda f: jls_with_restart(f, 16, 3, dri_len=5), 1)
write_case('jls-lse-u12', u12, False, 12, JPEGLSLossless, lambda f: jls_with_lse(f, 12, 16), 1)

# JPEG с потерями: 8 бит (Pillow), 12 бит (свой кодер): неполные блоки по краям, рестарты, 16-битные таблицы
write_case('jpgb-u8', u8, False, 8, JPEGBaseline8Bit, lambda f: jpeg_pillow(f), 1)
write_case('jpgb-u8-rst', u8, False, 8, JPEGBaseline8Bit, lambda f: jpeg_pillow(f, 70, restart=2), 1)
write_case('jpgx-u12', u12, False, 12, JPEGExtended12Bit, lambda f: jpeg_dct(f, 12, 0.5, pq=1), 1)
write_case('jpgx-u12-rst', u12, False, 12, JPEGExtended12Bit, lambda f: jpeg_dct(f, 12, 1.0, restart=3), 1)
u12m = phantom(33, 41, 3, False, 12, seed=5)
write_case('jpgx-u12-multi', u12m, False, 12, JPEGExtended12Bit, lambda f: jpeg_dct(f, 12, 0.3, pq=1), 3)

# ---------- внешний эталон из тестовых файлов pydicom ----------
if REF:
    from pydicom.data import get_testdata_file
    REF.mkdir(parents=True, exist_ok=True)
    names = ['MR_small_jp2klossless.dcm', 'MR_small_jpeg_ls_lossless.dcm', 'MR_small_RLE.dcm', 'JPEGLSNearLossless_16.dcm',
             'JPEG2000.dcm', 'JPEG-LL.dcm', 'JPGLosslessP14SV1_1s_1f_8b.dcm', 'emri_small_jpeg_2k_lossless.dcm',
             'emri_small_jpeg_ls_lossless.dcm', 'emri_small_RLE.dcm', '693_J2KR.dcm', 'MR2_J2KR.dcm', 'RG1_J2KR.dcm',
             'JPGExtended.dcm']
    index = []
    for n in names:
        p = get_testdata_file(n, download=True)
        ds = pydicom.dcmread(p)
        arr = ds.pixel_array
        (REF / n).write_bytes(Path(p).read_bytes())
        np.asarray(arr, dtype='<i4').tofile(REF / (n + '.i32'))
        index.append({'file': n, 'transferSyntax': str(ds.file_meta.TransferSyntaxUID), 'rows': int(ds.Rows), 'cols': int(ds.Columns),
                      'frames': int(ds.get('NumberOfFrames', 1) or 1), 'signed': int(ds.PixelRepresentation),
                      'bitsStored': int(ds.BitsStored)})
        print('ref', n, arr.shape, arr.dtype)
    (REF / 'index.json').write_text(json.dumps(index, indent=1))
