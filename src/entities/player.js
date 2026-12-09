/**
 * player.js
 * プレイヤーキャラクターの移動（仕様8-1・8-2）。シミュレーション側（Tick単位）で動く。
 *
 * - 通常移動 / ダッシュ（スタミナ消費なし、無制限）
 * - スライディング: 開始時に速度が出て、摩擦で徐々に減速する（慣性あり）
 * - ジャンプ: 通常のジャンプ
 * - スライディング中にジャンプすると、スライディングの速度を空中でも引き継ぐ
 *   → 通常移動・ダッシュより若干速く移動できる
 *
 * - 地形の段・土台の上に立つ。段差が stepHeight 以下なら上れる。1段（1ブロック）はジャンプで上れる
 * - 落下ダメージ（仕様8-4）: 3ブロックを超えた分を切り上げ、1ブロックにつき
 *   1ポイント（HP20中の1）＝体力100換算で5ダメージ
 *
 * 数値は data/systems/config.json の player（すべて仮値。安全高度・計算式は仕様27で未確定）。
 */
const { Vector3 } = BABYLON;

export const PlayerMoveState = {
  NORMAL: 'normal',
  SLIDING: 'sliding',
};

export class Player {
  constructor(playerConfig, grid, groundLevelAt = () => 0) {
    this.config = playerConfig;
    this.grid = grid;
    /** セルの地面の高さ（地形の段・土台） */
    this.groundLevelAt = groundLevelAt;
    /**
     * 点の床の高さ（坂の上では小数）。ref より下で一番高い床（宙に浮いた土台の下も歩ける）。main から factory.floorBelow を設定
     * @type {(x:number, z:number, ref:number) => number}
     */
    this.surfaceAt = (x, z) => this.groundLevelAt(Math.floor(x), Math.floor(z));
    /** セルに体（足元 feet から height まで）が入れないか。main から factory.walkBlocked を設定。null なら grid だけで判定 */
    this.walkBlockedAt = null;
    /** 壁（グリッドの縁）をまたげないか。main から factory.walls.blocksWalker を設定 */
    this.edgeBlockedAt = null;
    /** 空中で一番高かった位置（落下ダメージ用） */
    this.peakY = 0;
    /** ダメージを受けたとき (amount, reason) */
    this.onDamage = null;

    this.position = new Vector3(0, 0, 0);
    this.velocity = new Vector3(0, 0, 0);
    this.facingAngle = Math.PI; // モデルの向き（rotation.y）。π で北向き
    this.onGround = true;
    this.moveState = PlayerMoveState.NORMAL;
    /** スライディングからのジャンプ中は、空中で水平速度を保つ */
    this.carryingMomentum = false;

    this.health = playerConfig.maxHealth;
    this.maxHealth = playerConfig.maxHealth;

    // 1Tick内で処理する入力（描画フレーム側から積まれる）
    this.queuedJump = false;
    this.queuedSlide = false;
    /** パラシュートを装備しているか（main が装備枠から設定）・開いているか（仕様 4-5） */
    this.hasParachute = false;
    this.parachuteOpen = false;
    /** 採掘中など、移動を止めたいとき true */
    this.movementLocked = false;
  }

  get horizontalSpeed() {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get isSliding() {
    return this.moveState === PlayerMoveState.SLIDING;
  }

  /**
   * 1Tick分の更新
   * @param {number} dt Tickの長さ（秒）
   * @param {{x:number,z:number}} moveDirection ワールド座標での入力方向（長さ0〜1）
   * @param {boolean} wantsDash ダッシュ入力
   */
  tick(dt, moveDirection, wantsDash) {
    const config = this.config;
    this.wantsDash = Boolean(wantsDash);
    if (this.movementLocked) {
      moveDirection = { x: 0, z: 0 };
      this.queuedJump = false;
      this.queuedSlide = false;
    }
    const inputLength = Math.hypot(moveDirection.x, moveDirection.z);

    // --- スライディング開始 ---
    if (this.queuedSlide && this.onGround && this.moveState === PlayerMoveState.NORMAL && inputLength > 0.1) {
      this.moveState = PlayerMoveState.SLIDING;
      const startSpeed = Math.max(config.slideStartSpeed, this.horizontalSpeed);
      this.velocity.x = (moveDirection.x / inputLength) * startSpeed;
      this.velocity.z = (moveDirection.z / inputLength) * startSpeed;
    }
    this.queuedSlide = false;

    // --- ジャンプ ---
    if (this.queuedJump && this.onGround) {
      this.velocity.y = config.jumpVelocity;
      this.onGround = false;
      if (this.moveState === PlayerMoveState.SLIDING) {
        // スライディングの慣性を引き継ぐ
        this.carryingMomentum = true;
        this.velocity.x *= config.slideJumpCarry;
        this.velocity.z *= config.slideJumpCarry;
        this.moveState = PlayerMoveState.NORMAL;
      }
    }
    else if (this.queuedJump && !this.onGround && this.hasParachute && !this.parachuteOpen && !this.swimming && this.velocity.y < 0) {
      // 空中でジャンプ: パラシュートを開く（落下ダメージなし・ゆっくり降りる）
      this.parachuteOpen = true;
      this.carryingMomentum = false;
      this.onParachute?.(true);
    }
    this.queuedJump = false;
    if (this.parachuteOpen && (this.onGround || this.swimming || !this.hasParachute)) {
      this.parachuteOpen = false;
      this.onParachute?.(false);
    }

    // --- 水平方向の速度 ---
    if (this.moveState === PlayerMoveState.SLIDING) {
      // 摩擦で減速。進行方向をわずかに入力側へ寄せる
      const speed = Math.max(0, this.horizontalSpeed - config.slideFriction * dt);
      if (speed < config.slideMinSpeed) {
        this.moveState = PlayerMoveState.NORMAL;
      } else {
        const currentDir = { x: this.velocity.x / this.horizontalSpeed, z: this.velocity.z / this.horizontalSpeed };
        const steer = inputLength > 0.1 ? 2.0 * dt : 0;
        const dirX = currentDir.x + (moveDirection.x - currentDir.x) * steer;
        const dirZ = currentDir.z + (moveDirection.z - currentDir.z) * steer;
        const dirLength = Math.hypot(dirX, dirZ) || 1;
        this.velocity.x = (dirX / dirLength) * speed;
        this.velocity.z = (dirZ / dirLength) * speed;
      }
    }

    if (this.moveState === PlayerMoveState.NORMAL) {
      const targetSpeed = (wantsDash ? config.dashSpeed : config.walkSpeed) * (this.swimming ? 0.5 : 1) * (this.speedScale ?? 1); // speedScale: 構えている間は遅く（2026-12-09） // 泳ぐ間は半分の速さ（2026-12-05）
      const targetX = moveDirection.x * targetSpeed;
      const targetZ = moveDirection.z * targetSpeed;

      if (!this.onGround && this.carryingMomentum) {
        // 慣性ジャンプ中: 速度はほぼ維持し、少しだけ方向を変えられる
        const speed = this.horizontalSpeed;
        this.velocity.x += (targetX - this.velocity.x) * config.airControl * dt * 4;
        this.velocity.z += (targetZ - this.velocity.z) * config.airControl * dt * 4;
        const newSpeed = this.horizontalSpeed || 1;
        const keep = Math.max(speed, targetSpeed) / newSpeed;
        if (inputLength > 0.1) {
          this.velocity.x *= keep;
          this.velocity.z *= keep;
        }
      } else if (!this.onGround) {
        // 通常ジャンプ中は空中でもある程度操作できる
        const rate = Math.min(1, dt * 6);
        this.velocity.x += (targetX - this.velocity.x) * rate;
        this.velocity.z += (targetZ - this.velocity.z) * rate;
      } else {
        // 地上: すばやく目標速度へ（着地直後に高速だった場合は少しずつ落とす）
        const rate = Math.min(1, dt * (this.horizontalSpeed > targetSpeed + 0.5 ? 5 : 18));
        this.velocity.x += (targetX - this.velocity.x) * rate;
        this.velocity.z += (targetZ - this.velocity.z) * rate;
      }
    }

    // --- 重力 ---
    if (!this.onGround) {
      this.velocity.y -= config.gravity * dt;
      if (this.parachuteOpen) {
        this.velocity.y = Math.max(this.velocity.y, -(config.parachuteFallSpeed ?? 2.4));
      }
    }

    // --- 位置の更新と当たり判定（X・Z を別々に解決） ---
    this.moveAxis('x', this.velocity.x * dt);
    this.moveAxis('z', this.velocity.z * dt);

    // 上下: 足元の地面（段・土台・坂）に立つ。段から踏み出したら落ちる。坂を下るときは地面に沿う
    const height = this.config.height ?? 1.7;
    const ground = this.surfaceAt(this.position.x, this.position.z, this.position.y + 0.3);
    if (this.onGround && this.position.y > ground + 0.01 && this.position.y - ground < 0.3 && this.velocity.y <= 0) {
      this.position.y = ground;
      this.peakY = ground;
    }
    if (this.onGround && this.position.y > ground + 0.01) {
      this.onGround = false;
      this.peakY = this.position.y;
    }
    if (!this.onGround && this.velocity.y > 0 && this.peakY < this.position.y) this.peakY = this.position.y;
    this.position.y += this.velocity.y * dt;
    // 上に浮いた土台などがあれば頭をぶつけて止まる
    if (this.velocity.y > 0 && this.walkBlockedAt) {
      const cx = Math.floor(this.position.x);
      const cz = Math.floor(this.position.z);
      const head = this.position.y + height;
      if (this.ceilingAt?.(cx, cz, head - this.velocity.y * dt, head)) {
        this.position.y = Math.floor(head) - height - 0.001;
        this.velocity.y = 0;
      }
    }
    if (!this.onGround) this.peakY = this.parachuteOpen ? this.position.y : Math.max(this.peakY, this.position.y);
    if (this.position.y <= ground) {
      const wasInAir = !this.onGround;
      const fall = this.peakY - ground;
      this.position.y = ground;
      if (wasInAir) {
        this.onGround = true;
        this.carryingMomentum = false;
        if (this.parachuteOpen) {
          this.parachuteOpen = false;
          this.onParachute?.(false);
        }
        this.landed(fall);
      }
      this.velocity.y = 0;
      this.peakY = ground;
    }

    // 向き（移動している方向を向く）
    if (this.facingHold > 0) this.facingHold -= dt;
    else if (this.horizontalSpeed > 0.3) {
      // モデルの正面はローカル -Z。進行方向 (vx, vz) を向くための rotation.y
      this.facingAngle = Math.atan2(-this.velocity.x, -this.velocity.z);
    }
  }

  /**
   * 着地。計算: ceil(落下距離 − 3) ポイント（HP20基準）。
   * このゲームの体力100に合わせ、1ポイント = fallDamagePerBlock(5)。4ブロックで5、23ブロックで100（即死）。
   * 浮動小数の誤差で「ちょうど4ブロック」が2ポイントにならないよう、わずかに差し引いてから切り上げる。
   */
  landed(fall) {
    const safe = this.config.safeFallHeight ?? 3;
    const points = Math.ceil(fall - safe - 1e-3);
    if (points <= 0) return;
    const damage = points * (this.config.fallDamagePerBlock ?? 5);
    this.damage(damage, 'fall');
  }

  damage(amount, reason) {
    this.health = Math.max(0, this.health - amount);
    this.onDamage?.(amount, reason);
  }

  /** 攻撃した方向をしばらく向く（移動方向とは独立・仕様8-6） */
  faceTowards(angle, seconds = 0.5) {
    this.facingAngle = angle;
    this.facingHold = seconds;
  }

  heal(amount) {
    this.health = Math.min(this.maxHealth, this.health + amount);
  }

  /** 通れないセルか（設備・障害物・ワールド外・自分より高い段） */
  isBlocked(cellX, cellZ) {
    const height = this.config.height ?? 1.7;
    if (this.walkBlockedAt) {
      if (this.walkBlockedAt(cellX, cellZ, this.position.y, this.config.stepHeight ?? 0.35, height)) return true;
    } else if (this.grid.isBlockedForWalking(cellX, cellZ)) return true;
    // 坂のセルは、自分にいちばん近い所の高さで判定する（坂の下の端からは入れて、横の高い所からは入れない）
    const step = this.config.stepHeight ?? 0.35;
    const nearX = Math.max(cellX, Math.min(this.position.x, cellX + 0.999));
    const nearZ = Math.max(cellZ, Math.min(this.position.z, cellZ + 0.999));
    const target = this.surfaceAt(nearX, nearZ, this.position.y + height);
    if (target <= this.position.y + step) return false;
    // 坂の続き: 境目のすぐ手前（自分の側）の地面とつながっていれば通れる。
    // 1セルで1段の坂は、体の端が上の段に触れる時点ではまだ足元が低いので、高さの差だけで判定すると坂の途中で止まってしまう
    const dx = this.position.x - nearX;
    const dz = this.position.z - nearZ;
    const length = Math.hypot(dx, dz);
    if (length > 1e-6) {
      const before = this.surfaceAt(nearX + (dx / length) * 0.02, nearZ + (dz / length) * 0.02, this.position.y + height);
      if (target - before <= 0.06 && before <= this.position.y + step) return false;
    }
    return true;
  }

  /** 1軸だけ移動し、通れないセルにめり込んだら押し戻す */
  moveAxis(axis, amount) {
    if (amount === 0) return;
    const radius = this.config.radius;
    const before = this.position[axis];
    this.position[axis] += amount;
    // 壁（グリッドの縁）: 体の端が縁の線を越えたら押し戻す（2026-12-05）
    if (this.edgeBlockedAt) {
      const lineAxis = axis === 'x' ? 'v' : 'h';
      const other = axis === 'x' ? this.position.z : this.position.x;
      const lead = amount > 0 ? radius : -radius;
      const from = before + lead;
      const to = this.position[axis] + lead;
      const line = amount > 0 ? Math.floor(to) : Math.ceil(to);
      const crosses = amount > 0 ? line > from - 1e-6 && line <= to : line < from + 1e-6 && line >= to;
      const height = this.config.height ?? 1.7;
      if (crosses && this.edgeBlockedAt(lineAxis, line, other - radius + 0.02, other + radius - 0.02, this.position.y, this.config.stepHeight ?? 0.35, height)) {
        this.position[axis] = line - lead - Math.sign(amount) * 0.001;
        if (axis === 'x') this.velocity.x = 0;
        else this.velocity.z = 0;
        return;
      }
    }

    const minX = Math.floor(this.position.x - radius);
    const maxX = Math.floor(this.position.x + radius);
    const minZ = Math.floor(this.position.z - radius);
    const maxZ = Math.floor(this.position.z + radius);

    for (let cellX = minX; cellX <= maxX; cellX += 1) {
      for (let cellZ = minZ; cellZ <= maxZ; cellZ += 1) {
        if (!this.isBlocked(cellX, cellZ)) continue;
        // 円とセル（正方形）の重なりを判定
        const nearestX = Math.max(cellX, Math.min(this.position.x, cellX + 1));
        const nearestZ = Math.max(cellZ, Math.min(this.position.z, cellZ + 1));
        const dx = this.position.x - nearestX;
        const dz = this.position.z - nearestZ;
        if (dx * dx + dz * dz >= radius * radius) continue;

        if (axis === 'x') {
          this.position.x = amount > 0 ? cellX - radius - 0.001 : cellX + 1 + radius + 0.001;
          if (this.moveState !== PlayerMoveState.SLIDING) this.velocity.x = 0;
          else this.velocity.x *= -0.2;
        } else {
          this.position.z = amount > 0 ? cellZ - radius - 0.001 : cellZ + 1 + radius + 0.001;
          if (this.moveState !== PlayerMoveState.SLIDING) this.velocity.z = 0;
          else this.velocity.z *= -0.2;
        }
        return;
      }
    }
  }

  toJSON() {
    return {
      x: this.position.x,
      y: this.position.y,
      z: this.position.z,
      facingAngle: this.facingAngle,
      health: this.health,
    };
  }

  loadFrom(saved) {
    this.position.set(saved.x, saved.y ?? 0, saved.z);
    this.velocity.set(0, 0, 0);
    this.facingAngle = saved.facingAngle ?? Math.PI;
    this.health = saved.health ?? this.maxHealth;
    this.onGround = this.position.y <= this.surfaceAt(this.position.x, this.position.z, this.position.y + 0.3) + 0.01;
    this.peakY = this.position.y;
    this.moveState = PlayerMoveState.NORMAL;
  }
}
