"""Synthetic 3D 'nuclei' stacks to test the viewer's TIFF reader and its segmentation against known answers.

Writes to the folder given (default test-data/): the same 2-channel image as
  nuclei_plain.tif   plain multi-page TIFF, channel 1 only, no pixel size
  nuclei_imagej.tif  ImageJ hyperstack (channels, slices, spacing, unit=micron)
  nuclei_ome.tif     OME-TIFF with physical sizes and channel names
plus nuclei_truth.npz: the label image (0 = background) and each nucleus' centre (µm) and true volume.

    .venv/bin/python scripts/make_test_tiff.py [outdir]
"""
import sys
from pathlib import Path
import numpy as np
import tifffile

out = Path(sys.argv[1] if len(sys.argv) > 1 else 'test-data'); out.mkdir(parents=True, exist_ok=True)
rng = np.random.default_rng(3)
Z, Y, X = 60, 256, 256
vz, vy, vx = 1.0, 0.5, 0.5  # µm
zz, yy, xx = np.meshgrid(np.arange(Z) * vz, np.arange(Y) * vy, np.arange(X) * vx, indexing='ij')

labels = np.zeros((Z, Y, X), np.uint16)
centres, radii = [], []
# well separated nuclei, plus three touching pairs to test splitting
while len(centres) < 30:
    c = np.array([rng.uniform(12, Z * vz - 12), rng.uniform(10, Y * vy - 10), rng.uniform(10, X * vx - 10)])
    r = rng.uniform(4, 6.5)
    if all(np.linalg.norm(c - c2) > r + r2 + 3 for c2, r2 in zip(centres, radii)): centres.append(c); radii.append(r)
for k in range(3):  # touching pair: two spheres overlapping slightly
    base = np.array([Z * vz / 2, 18 + 30 * k, 112.0]); r = 5.0
    for d in (-1, 1): centres.append(base + [0, 0, d * 0.85 * r]); radii.append(r)
for i, (c, r) in enumerate(zip(centres, radii), start=1):
    m = (zz - c[0]) ** 2 + (yy - c[1]) ** 2 + (xx - c[2]) ** 2 <= r * r
    labels[m & (labels == 0)] = i

ch1 = (100 + 900 * (labels > 0)).astype(np.float32)
ch1 = ch1 + rng.normal(0, 60, ch1.shape)
ch2 = (80 + 400 * np.exp(-((yy - 64) ** 2) / 8) + rng.normal(0, 30, (Z, Y, X))).astype(np.float32)  # a band, so channel 2 differs
ch1 = np.clip(ch1, 0, 65535).astype(np.uint16); ch2 = np.clip(ch2, 0, 65535).astype(np.uint16)

tifffile.imwrite(out / 'nuclei_plain.tif', ch1, compression='zlib')
tifffile.imwrite(out / 'nuclei_imagej.tif', np.stack([ch1, ch2], 1)[np.newaxis], imagej=True, compression='zlib',
                 resolution=(1 / vx, 1 / vy), metadata={'spacing': vz, 'unit': 'micron', 'axes': 'TZCYX'})
tifffile.imwrite(out / 'nuclei_ome.tif', np.stack([ch1, ch2]), ome=True, compression='zlib',
                 metadata={'axes': 'CZYX', 'PhysicalSizeX': vx, 'PhysicalSizeY': vy, 'PhysicalSizeZ': vz,
                           'PhysicalSizeXUnit': 'µm', 'PhysicalSizeYUnit': 'µm', 'PhysicalSizeZUnit': 'µm',
                           'Channel': {'Name': ['Nuclei', 'Band']}})
vol = np.bincount(labels.ravel())[1:] * vx * vy * vz
np.savez_compressed(out / 'nuclei_truth.npz', labels=labels, centres=np.array(centres), radii=np.array(radii), volumes=vol)
print(f'wrote {out}: {len(centres)} nuclei ({len(centres) - 6} single, 3 touching pairs), shape {Z}x{Y}x{X}, voxel {vx}x{vy}x{vz} µm')
