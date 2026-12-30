# Neuron Lab Pro: from demo to a tool scientists use on their own data

*The plan as written on 2026-12-05, kept for its reasoning. Much of it is built; see [viewer.md](viewer.md).*

## Where we stand (2026-12-05)
The current app is a guided tour of one dataset (MICrONS): cortex → synapse → molecules, with VR, hands and voice.
It can't open a scientist's own images, measure anything, or save results, so it is a demo, not a tool yet.

## What scientists ask for (research)
- Community surveys (COBA 2020: 484 people; 2022: 493) put these needs first: documentation and tutorials,
  user-friendly software, and better segmentation. "3D/volume" is ranked among the things people most wish were better solved.
- OME-Zarr is the format the field is converging on (EMBL's own team supports it). Browser viewers exist:
  Neuroglancer (huge data, steep learning curve), vizarr/Avivator (mostly 2D slices). Find Nuclei Viewer is the
  only browser viewer we found with documented annotation export (CSV/GeoJSON).
- VR tools exist (syGlass, ConfocalVR, vLUME, DIVA), but they are desktop apps that need a PC and usually a licence.
  A 2017 study found that defining regions of interest by hand in VR is especially effective.
- EMBL's VR internship lists the same gap: VR for OME-Zarr, annotation, data export, and remote deployment.

## The gap we can fill
A zero-install, browser-based 3D/VR viewer for OME-Zarr, with probes, measurements and annotation export.
- Data never leaves the machine: local folders are read in the browser, with no upload.
- VR opens from one link in the Quest browser, with no PC and no licence.

## Phases (each ships on its own)
1. **Open your data.** Load OME-Zarr from a URL or a local folder (File System Access API, nothing uploaded).
   Volume rendering (ray-marched, multiscale: coarse level first, then refine) plus 3 orthogonal slices, with
   channel colours and contrast, and voxel size taken from the metadata.
   Test data: public IDR OME-Zarr samples.
2. **Probe and measure:**
   - Point probe: value at a voxel, with µm coordinates.
   - Line probe: intensity profile along a line.
   - Sphere/box ROI: mean, max, voxel count and volume in µm³.
   - Ruler.
   - On neuron data, a virtual electrode: the cells within a radius, with their activity traces and distances.
3. **Annotate and export.** Points and regions with labels and notes, autosaved locally. Export as CSV and JSON
   (Neuroglancer-compatible); import them back. Share a link that restores the same view (state in the URL, not the data).
4. **VR on your own data.** The probe in your controller (live readout), annotation by pointing, and a measuring
   ray. This needs a headset test.
5. **Docs and onboarding.** A 2-minute tutorial inside the app, sample datasets, and a "what's real" panel for any
   modelled content.

## Deploy (Firebase Hosting)
- The built site is ~170 MB, mostly the synapse scenes (125 MB). The free Spark plan includes 10 GB of storage and
  10 GB/month of transfer (some pages say 360 MB/day). A first visit loads ~45 MB, so the free tier covers roughly
  200 full visits a month.
- Stay on Spark (no billing account): if a post goes viral, the site pauses instead of running up a bill.
- Later: serve the heavy meshes from the public MICrONS bucket or Cloudflare R2 (free egress).
- WebXR needs https, which Firebase provides, so VR works from the live link.
- Scientists' own data is never uploaded to our hosting. It is read locally or from their own URL.

## Not in scope (be honest)
- No AI segmentation in v1 (napari/Cellpose do it well; we can import their label images instead).
- Not built for petascale data; Neuroglancer stays the tool for that.
