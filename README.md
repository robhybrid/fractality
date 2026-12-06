# fractality

Fullscreen fractal instrument. The picture is rendered on the CPU so it still appears when a GPU shader will not compile. A WebGL1 pass is used only as an enhancement.

The **Marble Marcher** 3D fractal is the kaleidoscopic IFS from [CodeParade’s Marble Marcher](https://github.com/HackerPoet/MarbleMarcher) (also used in the [WebGPU port](https://github.com/grinstead/MarbleMarcherWebGPU)): absolute fold, menger fold, rotations, then scale and offset. It ray-marches on WebGPU when available, with the same CPU fallback as the other 3D shapes. Scale, Angle Z/X, Offset X/Y/Z, and orbit colour are all exposed; each fold parameter can be animated (rotations cyclic or wave, others wave) with a shared speed multiplier.

```bash
npm install
npm run dev
```

Open http://localhost:5173. Press `H` to hide the panel. The same keys work while it is hidden.

The animated palette is cycled by a small WebGL1 pass when it compiles and matches the CPU on a test frame; otherwise the CPU paints every frame. URL switches: `?present=2d` forces CPU painting, `?present=blit` copies the GL result into the 2D canvas instead of layering it on top, `?gpu=tiles` lets an experimental tiled WebGL1 escape kernel (f32, with perturbation for deep Mandelbrot views) compute frames. `/bench.html` on the dev server times the CPU workers, WebGL1 and WebGPU kernels on your machine.
