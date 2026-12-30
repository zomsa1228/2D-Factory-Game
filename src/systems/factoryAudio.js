/*
 * 工場の音を、設備の置いてある場所から鳴らす（仕様 #771・#797、2026-12-30）
 * Babylon.js の標準の音（AudioV2 の空間音）を使う: https://doc.babylonjs.com/features/featuresDeepDive/audio/v2/playingSoundsMusic/
 * - 設備は1台ずつ。近い順に PC 16台・スマホ 8台まで。HRTF なので前と後ろも聞き分けられる
 * - ベルトは近くの分をまとめて1つの音にする
 * - 聞く位置: 一人称はカメラ、三人称は主人公とカメラの間（オプションの factoryEar）
 * 音は sounds/factory-loops.mp3 の1本に入っている（遊べる版のファイル数の上限のため）
 */
export const MACHINE_RANGE = 18; // 設備の音が聞こえる距離（マス）
export const BELT_RANGE = 10; // ベルトの音が聞こえる距離
const NEAR = 2; // この距離までは最大の音量（大きい設備のすぐ横まで）
const MACHINE_VOLUME = 0.5;
const BELT_VOLUME = 0.35;
const FADE = 0.3; // 鳴り始め・鳴り終わりの秒数
const KEEP_BONUS = 1; // 鳴っている設備を1マス近いとみなす（同じくらいの距離で、鳴る設備が何度も入れ替わらないように）
const EAR_HEIGHT = 1.5;

/** 設備の id → factory-loops.mp3 の中の [始まり, 長さ]（秒） */
const LOOPS = {
  miner: [0.1, 5.0],
  smelter: [5.3, 6.0],
  constructor: [11.5, 6.0],
  assembler: [17.7, 6.21],
  manufacturer: [24.11, 6.0],
  foundry: [30.31, 6.0],
  biomass_burner: [36.51, 6.0],
  coal_generator: [42.71, 8.0],
  fuel_generator: [50.91, 6.0],
  geyser_power_plant: [57.11, 5.6],
  pump: [62.91, 3.8],
  water_pump: [66.91, 6.0],
  water_extractor: [73.11, 6.0],
  oil_extractor: [79.31, 5.34],
  refinery: [84.85, 6.0],
  filler: [91.05, 6.0],
  air_compressor: [97.25, 6.0],
  electrolyzer: [103.45, 6.0],
  blender: [109.65, 6.0],
  cooker: [115.85, 6.0],
  composter: [122.05, 4.5],
  spinner: [126.75, 5.68],
};
/** 旧型は似た設備の音を使う */
const SAME_AS = new Map([['roaster', 'smelter'], ['blast_furnace', 'foundry'], ['synthesizer', 'blender']]); // Map: id「constructor」が Object の物と混ざらないように

/** 設備の音の名前（音の無い設備は null） */
export function loopOf(def) {
  const id = SAME_AS.get(def?.id) ?? def?.id;
  return Object.hasOwn(LOOPS, id) ? id : null;
}

export class FactoryAudio {
  constructor(game) {
    this.game = game;
    this.ear = new BABYLON.Vector3();
    this.rotation = new BABYLON.Quaternion();
    this.maxVoices = window.matchMedia?.('(pointer: coarse)').matches ? 8 : 16;
    /** 設備 → 鳴らしている音 */
    this.voices = new Map();
    this.belt = null;
    game.audio.onVolumes = () => this.applyVolume();
  }

  /** 最初に鳴らすときに1回だけ準備する。音の出口（AudioContext）はほかの音と同じ物を使う */
  prepare() {
    this.ready ??= this.setup().catch((error) => console.warn('工場の音を準備できませんでした', error));
    return Boolean(this.engine);
  }

  async setup() {
    const { audio } = this.game;
    const engine = await BABYLON.CreateAudioEngineAsync({
      audioContext: audio.ctx,
      listenerEnabled: true,
      listenerAutoUpdate: false,
      disableDefaultUI: true,
      // 止める・再開するのは core/audio.js（タブを裏に回したときなど）
      resumeOnInteraction: false,
      resumeOnPause: false,
    });
    const [machines, belt] = await Promise.all(['factory-loops', 'loop-belt'].map(async (file) => {
      const buffer = await audio.load(file);
      return buffer && BABYLON.CreateSoundBufferAsync(buffer, {}, engine);
    }));
    this.buffers = { machines, belt };
    this.engine = engine;
    this.applyVolume();
  }

  applyVolume() {
    const { audio } = this.game;
    this.engine?.setVolume(audio.settings.muted ? 0 : audio.settings.master * audio.busLevel('machine'), { duration: 0.1 });
  }

  /** 毎フレーム: 聞く位置と向き。向きは水平だけ使う（画面の奥 = 前、手前 = 後ろ） */
  updateListener(vehicle) {
    const { game, ear } = this;
    const body = vehicle ?? game.player.position;
    ear.set(body.x, (body.y ?? 0) + EAR_HEIGHT, body.z);
    const camera = game.cameraRig?.camera;
    if (!camera) return;
    // 上から見渡している間は、カメラが遠すぎて何も聞こえなくなるので、主人公の位置で聞く
    if (!game.overview?.active) BABYLON.Vector3.LerpToRef(ear, camera.globalPosition, game.fpAim?.eyeMode ? 1 : game.settings.get('factoryEar') / 100, ear);
    if (!this.engine) return;
    const forward = camera.getForwardRay(1).direction;
    BABYLON.Quaternion.RotationYawPitchRollToRef(Math.atan2(forward.x, forward.z), 0, 0, this.rotation);
    const { listener } = this.engine;
    listener.position = ear;
    listener.rotationQuaternion = this.rotation;
    listener.update();
  }

  /**
   * @param {{ building: object, loop: string, at: {x:number,y:number,z:number} }[]} machines 聞こえる範囲で動いている設備
   * @param {{x:number,y:number,z:number}[]} belts 聞こえる範囲で物が流れているベルト
   */
  update(machines, belts) {
    if (!machines.length && !belts.length && !this.engine) return; // 工場を作るまでは音を読み込まない
    if (!this.prepare()) return;
    const { ear, voices } = this;
    const distance = (at) => Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z);
    for (const m of machines) m.order = distance(m.at) - (voices.has(m.building) ? KEEP_BONUS : 0);
    const wanted = new Map(machines.sort((a, b) => a.order - b.order).slice(0, this.maxVoices).map((m) => [m.building, m]));
    for (const [building, voice] of voices) {
      if (wanted.has(building)) continue;
      voices.delete(building);
      this.stop(voice);
    }
    for (const [building, { loop, at }] of wanted) {
      if (!voices.has(building)) voices.set(building, this.start(this.buffers.machines, LOOPS[loop], at, MACHINE_VOLUME));
    }

    // ベルト: 近いほど重くした平均の位置に、1つだけ置く。本数が増えても頭打ちにする
    let sum = 0;
    const center = new BABYLON.Vector3();
    for (const at of belts) {
      const weight = (1 - distance(at) / BELT_RANGE) ** 2;
      sum += weight;
      center.addInPlaceFromFloats(at.x * weight, at.y * weight, at.z * weight);
    }
    if (sum > 0.01) {
      center.scaleInPlace(1 / sum);
      const level = BELT_VOLUME * (1 - Math.exp(-sum * 0.25));
      const buffer = this.buffers.belt;
      this.belt ??= this.start(buffer, [0.1, (buffer?.duration ?? 1) - 0.2], center, level, { spatialRolloffFactor: 0 });
      this.belt.move(center, level);
    } else if (this.belt) {
      this.stop(this.belt);
      this.belt = null;
    }
  }

  /** 鳴らし始める。音を作るのは非同期なので、できる前に止められたときは鳴らさない */
  start(buffer, [from, length], at, volume, extra = {}) {
    const voice = {
      stopped: false,
      sound: null,
      volume,
      move(position, level) {
        if (this.sound) {
          this.sound.spatial.position = position;
          this.sound.spatial.update();
          if (Math.abs(level - this.volume) > 0.005) this.sound.setVolume(level, { duration: FADE });
        }
        this.volume = level;
      },
    };
    if (!buffer) return voice; // 読み込めなかった
    BABYLON.CreateSoundAsync('factory', buffer, {
      loop: true,
      loopStart: from,
      loopEnd: from + length,
      startOffset: from + Math.random() * length, // 同じ設備が並んでも、そろって鳴らないように
      volume: 0,
      spatialEnabled: true,
      spatialAutoUpdate: false,
      spatialPanningModel: 'HRTF',
      spatialDistanceModel: 'linear',
      spatialMinDistance: NEAR,
      spatialMaxDistance: MACHINE_RANGE,
      spatialPosition: new BABYLON.Vector3(at.x, at.y, at.z),
      ...extra,
    }, this.engine).then((sound) => {
      if (voice.stopped) {
        sound.dispose();
        return;
      }
      voice.sound = sound;
      sound.play();
      sound.setVolume(voice.volume, { duration: FADE });
    }).catch((error) => console.warn('工場の音を鳴らせませんでした', error));
    return voice;
  }

  stop(voice) {
    voice.stopped = true;
    if (!voice.sound) return;
    voice.sound.setVolume(0, { duration: FADE });
    setTimeout(() => voice.sound.dispose(), FADE * 1000 + 100);
  }
}
