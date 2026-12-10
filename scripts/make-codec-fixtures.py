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
    ExplicitVRLittleEndian, JPEG2000, JPEG2000Lossless, JPEGLSLossless, JPEGLSNearLossless,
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
    exact = ts not in (JPEGLSNearLossless, JPEG2000)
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

# ---------- внешний эталон из тестовых файлов pydicom ----------
if REF:
    from pydicom.data import get_testdata_file
    REF.mkdir(parents=True, exist_ok=True)
    names = ['MR_small_jp2klossless.dcm', 'MR_small_jpeg_ls_lossless.dcm', 'MR_small_RLE.dcm', 'JPEGLSNearLossless_16.dcm',
             'JPEG2000.dcm', 'JPEG-LL.dcm', 'JPGLosslessP14SV1_1s_1f_8b.dcm', 'emri_small_jpeg_2k_lossless.dcm',
             'emri_small_jpeg_ls_lossless.dcm', 'emri_small_RLE.dcm', '693_J2KR.dcm', 'MR2_J2KR.dcm', 'RG1_J2KR.dcm']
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
