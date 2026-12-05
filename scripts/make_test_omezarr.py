"""Writes a small 2-channel, 16-bit OME-Zarr v0.4 test image (synthetic: 'nuclei' + 'filaments') to test the viewer's
local-folder, multichannel and uint16 paths.  usage: python scripts/make_test_omezarr.py OUT.zarr"""
import sys, json, numpy as np, zarr
from scipy import ndimage

out = sys.argv[1]
rng = np.random.default_rng(1)
Z, Y, X = 60, 200, 240
nuc = np.zeros((Z, Y, X), np.float32)
zz, yy, xx = np.mgrid[0:Z, 0:Y, 0:X]
for _ in range(25):
    cz, cy, cx = rng.uniform([8, 15, 15], [Z - 8, Y - 15, X - 15]); r = rng.uniform(6, 11)
    nuc += np.exp(-(((zz - cz) * 2.0) ** 2 + (yy - cy) ** 2 + (xx - cx) ** 2) / (2 * r * r)) * rng.uniform(0.6, 1)
fil = np.zeros((Z, Y, X), np.float32)
for _ in range(40):
    p = rng.uniform([0, 0, 0], [Z, Y, X]); d = rng.normal(size=3); d /= np.linalg.norm(d)
    for t in np.linspace(-150, 150, 900):
        q = np.round(p + t * d).astype(int)
        if (q >= 0).all() and q[0] < Z and q[1] < Y and q[2] < X: fil[tuple(q)] = 1
fil = ndimage.gaussian_filter(fil, (0.5, 1.2, 1.2)) * 6
img = np.stack([nuc, fil]) * 3000 + rng.normal(120, 25, (2, Z, Y, X))
img = np.clip(img, 0, 65535).astype(np.uint16)

root = zarr.open_group(out, mode='w')
datasets = []
for lvl in range(2):
    a = img[:, :, :: 2 ** lvl, :: 2 ** lvl]
    root.create_dataset(str(lvl), data=a, chunks=(1, 30, 100, 120), dimension_separator='/')
    datasets.append({'path': str(lvl), 'coordinateTransformations': [{'type': 'scale', 'scale': [1, 0.5, 0.2 * 2 ** lvl, 0.2 * 2 ** lvl]}]})
root.attrs['multiscales'] = [{'version': '0.4', 'name': 'test_cells', 'datasets': datasets,
    'axes': [{'name': 'c', 'type': 'channel'}] + [{'name': k, 'type': 'space', 'unit': 'micrometer'} for k in 'zyx']}]
root.attrs['omero'] = {'channels': [{'label': 'Nuclei (synthetic)', 'color': '00A0FF', 'window': {'start': 100, 'end': 3000, 'min': 0, 'max': 65535}, 'active': True},
                                    {'label': 'Filaments (synthetic)', 'color': 'FF40C0', 'window': {'start': 100, 'end': 2500, 'min': 0, 'max': 65535}, 'active': True}]}
print('wrote', out, img.shape, img.dtype)
