# 第三者ソフトウェア・素材のライセンス表記（THIRD-PARTY NOTICES）

このゲームが使っている外部のソフトウェア・素材の著作権表示とライセンス本文です。各ライセンスが「複製物に含めること」を求めている表示をここにまとめています。素材の一覧と使い方は [README.md](README.md) の「クレジット」を見てください。

---

## Babylon.js 8.40.0 / babylonjs-loaders 8.40.0

- 配布元: https://www.babylonjs.com/ ・ https://github.com/BabylonJS/Babylon.js
- 読み込み: `vendor/babylonjs/` に同梱（npm の babylonjs 8.40.0 の babylon.js、babylonjs-loaders 8.40.0 の babylonjs.loaders.min.js。ライセンス本文の写しは vendor/babylonjs/LICENSE.md）
- ライセンス: Apache License 2.0（本文は下の「Apache License 2.0」）

NOTICE（babylonjs パッケージの NOTICE.md）:

```
Babylon.js
Copyright 2023 The Babylon.js team
```

---

## jsQR 1.4.0（QRコードの読み取り）

- 配布元: https://github.com/cozmo/jsQR
- 同梱: `src/lib/jsqr.min.js`（ファイル先頭に著作権表示あり、改変なし）
- ライセンス: Apache License 2.0（本文は下の「Apache License 2.0」）

```
jsQR
Copyright (c) Cosmo Wolfe
Licensed under the Apache License, Version 2.0
```

---

## qrcode-generator 1.4.4（QRコードの生成）

- 配布元: https://github.com/kazuhikoarase/qrcode-generator ・ http://www.d-project.com/
- 同梱: `src/lib/qrcode.min.js`（ファイル先頭に著作権表示あり、改変なし）
- ライセンス: MIT License
- 「QRコード」は株式会社デンソーウェーブの登録商標です（The word "QR Code" is registered trademark of DENSO WAVE INCORPORATED）。

```
Copyright (c) 2009 Kazuhiko Arase

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

---

## Lucide（アイコン、lucide-static 1.81.0）

- 配布元: https://lucide.dev ・ https://github.com/lucide-icons/lucide
- 同梱: `src/ui/icons.js` に必要なアイコンの形（SVGパス）だけを埋め込み。線の太さ・端の形は表示時に指定
- ライセンス: ISC License。うち Feather 由来のアイコン（このゲームでは crosshair、target、corner-up-left、corner-up-right など）は MIT License

```
ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---
```

Feather 由来のアイコン（MIT License）:

```
The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
```

---

## フォント（`vendor/fonts/` に同梱）

- **M PLUS 1**（可変ウェイト、npm `@fontsource-variable/m-plus-1` 5.3.1 の woff2 を同梱）— Copyright 2021 The M+ FONTS Project Authors (https://github.com/coz-m/MPLUS_FONTS)。SIL Open Font License 1.1
- **Share Tech Mono**（npm `@fontsource/share-tech-mono` 5.3.0 の woff2 を同梱）— Copyright (c) 2012, Carrois Type Design, Ralph du Carrois (post@carrois.com www.carrois.com), with Reserved Font Name 'Share'。SIL Open Font License 1.1

OFL 1.1 はフォントと一緒に著作権表示とライセンス本文を配ることを求めています。本文は各フォルダの `vendor/fonts/m-plus-1/OFL.txt`・`vendor/fonts/share-tech-mono/OFL.txt` にあります（公式: https://openfontlicense.org/open-font-license-official-text/ ）。フォントは変更せず、配布元の分割（文字範囲ごとの woff2）のまま使っています。

---

## CMU Graphics Lab Motion Capture Database（主人公の動きの元データ）

`assets/hero.glb`（と `assets/heroGlbData.js`）の主人公の歩き・走り・待機・採掘・伐採・空中・着地の動きは、このデータベースのモーションキャプチャを主人公の骨格に移し替えて作っています。データそのもの（BVH など）は同梱していません。

The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

（このプロジェクトで使用したデータは mocap.cs.cmu.edu から取得しました。このデータベースは NSF EIA-0196217 の資金で作られました。）

使用したクリップ: 35_01（歩き）、09_11（走り・全力疾走）、82_08（待機）、80_71（つるはし）、124_07（斧）、75_01（空中）、16_01（着地）

---

## Poly Pizza の3Dモデル（家畜）

`assets/animals/animalGlbData.js` の家畜のモデルは Poly Pizza（https://poly.pizza/ ）から入手しました。使う動きだけ残し、大きさ・向き・材質を変えています。

- **Cow / Sheep / Pig** — Quaternius（https://quaternius.com/ ）。CC0 1.0 Universal（パブリックドメイン、https://creativecommons.org/publicdomain/zero/1.0/ ）
  - https://poly.pizza/m/5XSc2Fka3F ・ https://poly.pizza/m/C39AUXUUes ・ https://poly.pizza/m/TNvG3QUFlp
- **Chicken** — jeremy。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Chicken by jeremy [CC-BY] via Poly Pizza（https://poly.pizza/m/1YE8U35HXsI ）
  - 変更点: 大きさと向きをゲームに合わせ、材質をゲームの描き方に置き換えた。

---


## Poly Pizza の3Dモデル（銃）

`assets/guns/gunGlbData.js` の銃のモデルは Poly Pizza（https://poly.pizza/ ）から入手しました。面を減らし、大きさ・向き・材質を変え、テクスチャを単色にした物があります。

- **Assault Rifle** — Quaternius（https://quaternius.com/ ）。CC0 1.0 Universal（パブリックドメイン、https://creativecommons.org/publicdomain/zero/1.0/ ）。https://poly.pizza/m/Bgvuu4CUMV
- **AKM** — J-Toastie。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - AKM by J-Toastie [CC-BY] via Poly Pizza（https://poly.pizza/m/ZBBoDqAn0A ）
- **Scar-H** — Kristian M。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Scar-H by Kristian M [CC-BY] via Poly Pizza（https://poly.pizza/m/9A4jh0k82NZ ）
- **MPX** — austincford。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - MPX by austincford [CC-BY] via Poly Pizza（https://poly.pizza/m/p7sAqeuUWR ）
- **MK14** — austincford。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - MK14 by austincford [CC-BY] via Poly Pizza（https://poly.pizza/m/lNGPW2NGPZ ）
- **Kar98k** — AdamKokrito。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Kar98k by AdamKokrito [CC-BY] via Poly Pizza（https://poly.pizza/m/ntijptIGIw ）
- **Sniper Rifle** — Quaternius（https://quaternius.com/ ）。CC0 1.0 Universal（パブリックドメイン、https://creativecommons.org/publicdomain/zero/1.0/ ）。https://poly.pizza/m/ASOMZIErq3
- **Precision Rifle Chassis** — austincford。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Precision Rifle Chassis by austincford [CC-BY] via Poly Pizza（https://poly.pizza/m/XAhFlZjqoy ）
- **Mossberg 590A1** — J-Toastie。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Mossberg 590A1 by J-Toastie [CC-BY] via Poly Pizza（https://poly.pizza/m/eAh1oHY32T ）
- **Spas12 shotgun** — AdamKokrito。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Spas12 shotgun by AdamKokrito [CC-BY] via Poly Pizza（https://poly.pizza/m/nG2RqClIj2 ）
- **Double Barrel Shotgun** — J-Toastie。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Double Barrel Shotgun by J-Toastie [CC-BY] via Poly Pizza（https://poly.pizza/m/Emvvx56omx ）
- **9mm Pistol** — Quaternius。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - 9mm Pistol by Quaternius [CC-BY] via Poly Pizza（https://poly.pizza/m/BoZWhFdsj4 ）
- **Rigged Desert Eagle** — PuKkBuMXDD。Creative Commons Attribution 3.0（CC-BY 3.0、https://creativecommons.org/licenses/by/3.0/ ）
  - Rigged Desert Eagle by PuKkBuMXDD [CC-BY] via Poly Pizza（https://poly.pizza/m/e9k4dwOzCX ）
- **Revolver** — Quaternius（https://quaternius.com/ ）。CC0 1.0 Universal（パブリックドメイン、https://creativecommons.org/publicdomain/zero/1.0/ ）。https://poly.pizza/m/9C26wSpMS0
## Free Game 3D Assets の3Dモデル（自然物・道具・食べ物・乗り物）

- 配布元: Free Game 3D Assets（https://3d.freegameui.net/ ）
- ライセンス: CC0 1.0 Universal（パブリックドメイン）https://creativecommons.org/publicdomain/zero/1.0/
- 使用素材: nature-tree-conifer-kit / nature-tree-broadleaf-kit / nature-giant-boulder-kit / nature-terrain-grass-detail-kit / nature-flower-kit / fantasy-sword-one-handed-kit / fantasy-dagger-kit / fantasy-axe-kit / fantasy-spear-polearm-kit / fantasy-bow-kit / fantasy-arrow-quiver-kit / food-bread-kit / food-meat-kit / food-fish-kit / food-vegetable-kit / accessory-body-bag-kit / sf-handheld-gadget-kit / town-flatbed-truck-kit / sf-cargo-container-kit
- 改変: 部品を選び、テクスチャの色を頂点色に焼き込み、面を減らし、大きさ・向きを変えています（`tools/site-models/`）。クレジット表記は不要ですが、出どころを残すために記載しています。

## 効果音ラボ（効果音）

- https://soundeffect-lab.info/ ・ 利用規約: https://soundeffect-lab.info/agreement/
- クレジット表記は規約上は任意ですが、README の「クレジット」に全素材を載せています。
- 規約により、`sounds/` の音のファイルだけを取り出して再配布すること・直リンク・AI の学習データにすること・Content ID などへの登録は禁止です。

## Sonniss #GameAudioGDC 2026（効果音）

- https://sonniss.com/gameaudiogdc ・ Sonniss #GameAudioGDC Bundle Licensing Agreement
- 制作者: 344 Audio, CB Sounddesign, Cinematic Sound Design, David Dumais Audio, Epic Stock Media, Federico Soler, InMotionAudio, Jake Fielding, Sonic Bat, SoundBits, The Noisery, Victor Ermakov（素材ごとの対応は README の「クレジット」）
- ライセンスにより、ゲームに組み込んで商用・非商用で使え、クレジットは不要です（このゲームでは全素材を載せています）。音をそのままの形で販売・再配布すること、原作者を名乗ること、AI の学習に使うことは禁止です。`sounds/sn-*` は切り出し・音量の調整・一部モノラル化・ループ加工をしたものです。

## zukisuzuki（BGM）

- https://zukisuzukibgm.com/ ・ 利用規約: https://zukisuzukibgm.com/terms/
- 使用曲（2026年4月以前のアーカイブ曲）:
  Overflow / Reaction / Investment / Sweet Dreams / Call Me Again / Take Care / Access / Destiny / Waffle / My Hometown / Make It / Workshop — Music by zukisuzuki
- 著作権は zukisuzuki に帰属します。商用利用可・クレジット任意。音源データそのままの二次配布・転売、Content ID や JASRAC などへの登録、AI の学習への利用は禁止です。
- `music/zs/*.b64.txt` は 96kbps に再圧縮し、ゲームの中でだけ戻して鳴らせる形にしたものです。曲のファイルとして取り出して使わないでください。

## PeriTune（BGM、曲のファイルが無いときの代わり）

- https://peritune.com/ ・ 利用規約: https://peritune.com/about/
- 使用曲（すべて2026年2月以前の公開曲で、CC BY 4.0 https://creativecommons.org/licenses/by/4.0/ が適用されます）:
  Prairie / Desert2 / Sketch_Forest / Limpid_Water / Deep_Sea / Sea_Breeze / Pastorale3 / Resort — Music by PeriTune
- `music/` の曲は、ビットレートを下げて再圧縮しています（ループ版はループ版をそのまま使用）。
- 作者の規約により、YouTube の Content ID への登録・楽曲ファイル単体の再配布は禁止です。曲はゲームの背景（BGM）としてだけ使っています。

---

## Apache License 2.0（本文）

Babylon.js と jsQR に適用されます。

```
                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "{}"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright {yyyy} {name of copyright owner}

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.

```
