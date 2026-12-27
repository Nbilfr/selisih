# Selisih

Mencocokkan penjualan QRIS dengan uang yang benar-benar masuk ke bank, lalu menunjukkan nota mana yang uangnya kurang dan kenapa. Proyek demo: tokonya fiktif, datanya simulasi.

Demo: https://selisih-omega.vercel.app (tanpa daftar)

## Masalahnya

Uang QRIS melewati tiga catatan yang tidak pernah persis sama: nota kasir, laporan pencairan dari penyedia, dan mutasi bank. Penyedia memotong MDR, menggabungkan puluhan transaksi menjadi satu transfer, dan menahan pencairan akhir pekan. Kalau satu pembayaran hilang atau potongannya salah, selisihnya tenggelam di dalam jumlah gabungan.

## Yang ditemukan

- Pembayaran yang tidak ada di laporan pencairan
- MDR yang dipotong melebihi tarif, misalnya penyedia masih memakai tarif sebelum 1 Oktober 2026
- Uang masuk yang kurang dari jumlah di laporan, atau batch yang tidak pernah masuk
- Transaksi tercatat dua kali, dibayar tanpa nota, atau nominal kasirnya salah

Temuan yang bisa ditagih diunduh sebagai CSV per transaksi untuk dikirim ke penyedia.

## Menjalankan

Perlu Node.js 24+. Tanpa `DATABASE_URL`, aplikasi memakai PostgreSQL tertanam (PGlite) di folder `.data`.

```sh
npm install
npm run dev
```

Buka http://localhost:4100. Untuk server PostgreSQL 16+, isi `DATABASE_URL` lalu jalankan `node src/server/migrate.ts`.

## Cara kerja

**Nota ke laporan pencairan** ([match.ts](src/domain/match.ts)). Nomor referensi yang sama langsung berpasangan. Tanpa referensi, nominal harus sama dan waktunya berjarak paling jauh 10 menit. Pasangan hanya dibuat otomatis kalau kedua sisi tidak punya calon lain. Selebihnya menjadi saran yang diputuskan orang.

**Batch ke mutasi bank.** Satu transfer bisa berisi beberapa batch. Yang dicoba hanya batch berurutan, bukan semua kombinasi: dengan belasan batch, kombinasi bebas mudah menghasilkan jumlah yang kebetulan sama.

**Buku besar** ([ledger.ts](src/server/ledger.ts)). Penjualan dicatat kotor ke akun kas di perjalanan, lalu pindah ke bank saat dananya masuk. Constraint trigger menolak jurnal yang tidak seimbang saat commit. Peran database aplikasi tidak punya izin mengubah atau menghapus jurnal, jadi koreksi selalu berupa jurnal balik.

**Pemisahan data** ([schema.sql](src/server/schema.sql)). Tiap pengunjung mendapat ruang kerja sendiri. Setiap transaksi berjalan sebagai peran yang terkena row-level security, sehingga kueri yang lupa menyaring tetap tidak membaca data orang lain. Perubahan dalam satu ruang kerja antre lewat advisory lock.

**Impor.** Berkas diterima atau ditolak utuh, dengan alasan per baris. Mengimpor berkas yang sama dua kali tidak menggandakan data.

## Pemantauan

Situs publiknya mengirim satu jejak per permintaan ke [Telusur](https://telusur-ivory.vercel.app), yang bisa dilihat siapa saja. Isinya metode, pola rute, kode jawaban, lama kerja, dan nama kueri seperti `SELECT sale`. Isi berkas, kode ruang kerja, dan alamat IP tidak ikut ([telemetry.ts](src/server/telemetry.ts)). Salinan yang dipasang sendiri tidak mengirim apa pun.

## Tes

```sh
npm test
```

Setelah setiap operasi, tes memeriksa tiga hal: debit sama dengan kredit, saldo kas di perjalanan bisa dijelaskan per transaksi, dan saldo bank sama dengan mutasi yang sudah cocok. GitHub Actions menjalankannya di PGlite dan di PostgreSQL 17.

## Batasannya

- Format CSV-nya buatan sendiri. Ekspor asli dari bank atau penyedia perlu disesuaikan kolomnya.
- Refund belum didukung.
- Ruang kerja tidak punya akun. Siapa pun yang memegang cookie-nya bisa membukanya, dan isinya dihapus setelah tiga hari.
- Tarif MDR diambil dari [ringkasan Mekari Jurnal](https://www.jurnal.id/id/blog/blog-mdr-qris/) atas Siaran Pers BI No. 28/159/DKom. Periksa ke penyedia sebelum menagih.
