# Resize

Ubah ukuran gambar (JPG, PNG, WebP) dan PDF di komputer sendiri. Node.js + TypeScript + Koa. Tanpa database: file diproses di memori dan tidak disimpan.

## Menjalankan

```bash
npm install
npm start
```

Buka http://127.0.0.1:3000. Butuh Node.js 22 atau lebih baru.

| Variabel | Default | Arti |
|---|---|---|
| `PORT` | 3000 | Port HTTP (hanya `127.0.0.1`) |
| `MAX_UPLOAD_MB` | 20 | Batas ukuran upload |

## Fitur

- Gambar: ukuran per piksel atau persen, jaga perbandingan sisi, pilih format dan kualitas. Metadata dibuang, rotasi EXIF diterapkan.
- PDF: A4, A3, A5, Letter, Legal, ukuran sendiri, atau skala persen. Isi diskalakan proporsional dan dipusatkan.
- Kompresi PDF (opsional): hanya foto JPEG di dalam PDF yang dikodekan ulang. Teks tetap teks.

- Target ukuran file (KB) untuk gambar dan PDF: kualitas diatur otomatis, piksel dikurangi bila perlu. PDF yang isinya teks saja tidak bisa dipaksa mengecil; pesan error menyebut ukuran terkecilnya.

## Batasan

- Satu file per proses. Gambar maksimal 40 megapiksel, PDF maksimal 500 halaman.
- PDF terenkripsi ditolak. Tanda tangan digital menjadi tidak berlaku setelah diubah.
- PDF hasil scan yang bukan JPEG tidak mengecil.

## Pengembangan

`src/` berisi server, `src/web/` berisi kode browser, `public/` berisi HTML dan CSS. `npm test` mengompilasi, memeriksa tipe, dan menjalankan test. Kontrak API ada di `docs/openapi.yaml`.
