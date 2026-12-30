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
 * - しゃがみ（#739）: 止まっているときにスライディングの操作を押している間。背が低くなって高さ1マスの隙間に入れ、
 *   高台の端から落ちず、どの向きへも遅く歩く。隙間の中では、離しても立てる所に出るまでしゃがんだまま
 * - 遊びやすさのごまかし（#741）: 段の上面に足が近ければ少し持ち上げて乗せ、1マスの木・岩・壁に当たったら真横へずらす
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
  CROUCHING: 'crouching',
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
    /** しゃがむ操作を押しているか（main が毎フレーム設定） */
    this.crouchHeld = false;
    /** このTickの移動入力（長さ0〜1） */
    this.moveInput = { x: 0, z: 0 };
    /** 出られない円 { x, z, radius } を返す（Hub を建てるまで。main が設定）。制限が無ければ null */
    this.areaLimit = null;
    /** 円の端で止まったとき */
    this.onAreaLimit = null;
    /** 突き飛ばされている間の向きと残りの距離 { x, z, left }（敵の突進 #775） */
    this.knock = null;
    /** 剣の踏み込み { x, z, path, t, moved }（path = [[秒, 進んだ距離]…]）。歩く速さとは別に体を運ぶ */
    this.lunge = null;
    /** 踏み込む先 (x, z) の向きに相手がいて、これ以上近づかないとき true を返す（main が設定） */
    this.lungeBlocked = null;
    /** 採掘中など、移動を止めたいとき true */
    this.movementLocked = false;
  }

  get horizontalSpeed() {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  get isSliding() {
    return this.moveState === PlayerMoveState.SLIDING;
  }

  get isCrouching() {
    return this.moveState === PlayerMoveState.CROUCHING;
  }

  /** 今の背の高さ */
  get bodyHeight() {
    return this.isCrouching ? this.config.crouchHeight ?? 0.9 : this.config.height ?? 1.7;
  }

  /** 体（半径の四角）が重なるマス */
  *bodyCells() {
    const { radius } = this.config;
    for (let x = Math.floor(this.position.x - radius); x <= Math.floor(this.position.x + radius); x += 1) {
      for (let z = Math.floor(this.position.z - radius); z <= Math.floor(this.position.z + radius); z += 1) yield { x, z };
    }
  }

  /** 頭の上がふさがっていて立てないか */
  get lowCeiling() {
    if (!this.ceilingAt) return false;
    const { y } = this.position;
    for (const { x, z } of this.bodyCells()) {
      if (this.ceilingAt(x, z, y + this.bodyHeight, y + (this.config.height ?? 1.7))) return true;
    }
    return false;
  }

  /** 止まっているときに押したらしゃがむ。離したら立つ（立てない所ではしゃがんだまま） */
  updateCrouch(inputLength) {
    if (this.queuedSlide && this.crouchHeld && this.onGround && !this.swimming && this.moveState === PlayerMoveState.NORMAL && inputLength <= 0.1) {
      this.moveState = PlayerMoveState.CROUCHING;
    } else if (this.isCrouching && (!this.crouchHeld || this.swimming) && !this.lowCeiling) {
      this.moveState = PlayerMoveState.NORMAL;
    }
  }

  /**
   * 1Tick分の更新
   * @param {number} dt Tickの長さ（秒）
   * @param {{x:number,z:number}} moveDirection ワールド座標での入力方向（長さ0〜1）
   * @param {boolean} wantsDash ダッシュ入力
   */
  tick(dt, moveDirection, wantsDash) {
    const config = this.config;
    this.tickSeconds = dt;
    this.wantsDash = Boolean(wantsDash);
    if (this.movementLocked || this.knock) {
      moveDirection = { x: 0, z: 0 };
      this.queuedJump = false;
      this.queuedSlide = false;
    }
    const inputLength = Math.hypot(moveDirection.x, moveDirection.z);
    this.moveInput = moveDirection;
    this.updateCrouch(inputLength);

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

    if (this.moveState !== PlayerMoveState.SLIDING) {
      const targetSpeed = (this.isCrouching ? config.crouchSpeed ?? 1.5 : wantsDash ? config.dashSpeed : config.walkSpeed) * (this.swimming ? 0.5 : 1) * (this.speedScale ?? 1) * (this.chargeScale ?? 1); // chargeScale: 銃剣突撃の間は速く。 speedScale: 構えている間は遅く（2026-12-09） // 泳ぐ間は半分の速さ（2026-12-05）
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

    if (this.knock) this.stepKnock(dt);

    // --- 重力 ---
    if (!this.onGround) {
      this.velocity.y -= config.gravity * dt;
      if (this.parachuteOpen) {
        this.velocity.y = Math.max(this.velocity.y, -(config.parachuteFallSpeed ?? 2.4));
      }
    }

    // --- 位置の更新と当たり判定（X・Z を別々に解決） ---
    const from = { x: this.position.x, z: this.position.z };
    this.moveAxis('x', this.velocity.x * dt);
    this.moveAxis('z', this.velocity.z * dt);
    if (this.lunge) this.stepLunge(dt);
    this.keepInArea(from);
    if (this.knock && (this.knock.left <= 0 || (this.velocity.x === 0 && this.velocity.z === 0))) {
      this.knock = null;
      this.velocity.x = 0;
      this.velocity.z = 0;
    }

    this.liftOntoLedge(dt);

    // 上下: 足元の地面（段・土台・坂）に立つ。段から踏み出したら落ちる。坂を下るときは地面に沿う
    const height = this.bodyHeight;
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

  /** 向き (x, z) へ distance マス突き飛ばされる。壁や設備で止まる（仕様 #775） */
  knockBack(x, z, distance) {
    this.knock = { x, z, left: distance };
    this.moveState = PlayerMoveState.NORMAL;
    this.carryingMomentum = false;
    this.faceTowards(Math.atan2(x, z), 0.6); // 当たってきた方を向いたまま下がる
  }

  /** 剣の踏み込みを始める。向き (x, z) へ path どおりに進む */
  startLunge(x, z, path) {
    this.lunge = { x, z, path, t: 0, moved: 0 };
  }

  /** 踏み込みの1Tick分。歩いて進んだ分は差し引く。壁・設備・相手の手前と、段の端で止まる */
  stepLunge(dt) {
    const { lunge } = this;
    const { path } = lunge;
    if (!this.onGround || this.swimming || this.knock || this.movementLocked || this.moveState !== PlayerMoveState.NORMAL) {
      this.lunge = null;
      return;
    }
    lunge.t += dt;
    let i = 1;
    while (i < path.length - 1 && lunge.t > path[i][0]) i += 1;
    const [t0, d0] = path[i - 1];
    const [t1, d1] = path[i];
    const goal = d0 + (d1 - d0) * Math.min(1, (lunge.t - t0) / (t1 - t0));
    const walked = Math.max(0, this.velocity.x * lunge.x + this.velocity.z * lunge.z) * dt;
    const step = goal - lunge.moved - walked;
    lunge.moved = goal;
    if (step > 0 && !this.lungeBlocked?.(lunge.x, lunge.z)) {
      this.stayOnFloor = true;
      this.moveAxis('x', lunge.x * step);
      this.moveAxis('z', lunge.z * step);
      this.stayOnFloor = false;
    }
    if (lunge.t >= path[path.length - 1][0]) this.lunge = null;
  }

  /** 突き飛ばされている間の速度。このTickで残りの距離を使い切る */
  stepKnock(dt) {
    const { knock } = this;
    const step = Math.min(knock.left, (this.config.knockSpeed ?? 9) * dt);
    this.velocity.x = (knock.x * step) / dt;
    this.velocity.z = (knock.z * step) / dt;
    knock.left -= step;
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
    const height = this.bodyHeight;
    const step = this.stepUp;
    if (this.walkBlockedAt) {
      if (this.walkBlockedAt(cellX, cellZ, this.position.y, step, height)) return true;
    } else if (this.grid.isBlockedForWalking(cellX, cellZ)) return true;
    // 坂のセルは、自分にいちばん近い所の高さで判定する（坂の下の端からは入れて、横の高い所からは入れない）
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

  /** 足を上げて越えられる高さ。空中では、足が段の上面に近ければ引っかからない（#741） */
  get stepUp() {
    const step = this.config.stepHeight ?? 0.35;
    return this.onGround ? step : Math.max(step, this.config.ledgeAssist ?? 0);
  }

  /**
   * ジャンプで段に乗るごまかし（#741）: 落ち始めて、進む先の段の上面が足のすぐ上にあるときは、角から落とさず少しずつ持ち上げる
   */
  liftOntoLedge(dt) {
    const reach = this.config.ledgeAssist ?? 0;
    if (!reach || this.onGround || this.swimming || this.velocity.y > 0) return;
    const { x: inputX, z: inputZ } = this.moveInput;
    if (Math.hypot(inputX, inputZ) < 0.1) return;
    const { position } = this;
    const height = this.bodyHeight;
    for (const { x, z } of this.bodyCells()) {
      const nearX = Math.max(x, Math.min(position.x, x + 0.999));
      const nearZ = Math.max(z, Math.min(position.z, z + 0.999));
      // 進む向きにあるマスだけ
      if ((nearX - position.x) * inputX + (nearZ - position.z) * inputZ <= 0) continue;
      const top = this.surfaceAt(nearX, nearZ, position.y + reach);
      if (top <= position.y + 1e-3 || top - position.y > reach) continue;
      if (this.ceilingAt?.(x, z, top + 0.05, top + height)) continue;
      position.y = Math.min(top, position.y + (this.config.ledgeLiftSpeed ?? 6) * dt);
      this.velocity.y = 0;
      return;
    }
  }

  /** 今の位置で、体が通れないマスに重なっているか */
  bodyBlocked() {
    const { radius } = this.config;
    for (const { x, z } of this.bodyCells()) {
      const dx = this.position.x - Math.max(x, Math.min(this.position.x, x + 1));
      const dz = this.position.z - Math.max(z, Math.min(this.position.z, z + 1));
      if (dx * dx + dz * dz < radius * radius && this.isBlocked(x, z)) return true;
    }
    return false;
  }

  /** 横へ side ずれた所から、axis の向き（sign）へ少し進めるか */
  clearAhead(axis, sign, side) {
    const other = axis === 'x' ? 'z' : 'x';
    const { position } = this;
    const { radius } = this.config;
    const keep = { x: position.x, z: position.z };
    position[other] += side;
    const lead = position[axis] + sign * radius;
    const line = sign > 0 ? Math.floor(lead + 0.05) : Math.ceil(lead - 0.05);
    const wall = Math.abs(line - lead) <= 0.05 && this.edgeBlockedAt?.(axis === 'x' ? 'v' : 'h', line, position[other] - radius + 0.02, position[other] + radius - 0.02, position.y, this.stepUp, this.bodyHeight);
    position[axis] += sign * radius; // 角をかすめるだけの所では「よけた」とみなさない
    const clear = !wall && !this.bodyBlocked();
    position.x = keep.x;
    position.z = keep.z;
    return clear;
  }

  /**
   * 幅1マスの木・岩・壁に正面から当たったら、真横へずらしてよける（#741）。前には進めないままなので、斜めに回り込む動きにはならない。
   * 2マス以上続く物や、斜めに押しているとき（ふつうに横へ滑る）は何もしない
   */
  sideStep(axis, sign) {
    const speed = this.config.sideAssistSpeed ?? 0;
    const other = axis === 'x' ? 'z' : 'x';
    const ahead = this.moveInput[axis] * sign;
    const across = this.moveInput[other];
    if (!speed || ahead < 0.1 || Math.abs(across) > ahead * 0.5) return;
    const width = 1 + this.config.radius * 2; // 幅1マスの物をよけるのに、左右合わせて動く距離
    const distance = (way) => {
      for (let side = 0.05; side <= width + 0.1; side += 0.05) if (this.clearAhead(axis, sign, way * side)) return side;
      return Infinity;
    };
    const minus = distance(-1);
    const plus = distance(1);
    if (minus + plus > width + 0.15) return;
    const way = Math.abs(across) > ahead * 0.15 ? Math.sign(across) : minus < plus ? -1 : 1;
    const before = this.position[other];
    this.position[other] += way * Math.min(way < 0 ? minus : plus, speed * (this.tickSeconds ?? 1 / 60));
    if (this.bodyBlocked()) this.position[other] = before;
  }

  /** 円の外へ出ようとしたら端で止める（端に沿っては歩ける）。もう外にいるときは、それより遠くへは行けない */
  keepInArea(from) {
    const area = this.areaLimit?.();
    if (!area) return;
    const { position, velocity } = this;
    const limit = Math.max(area.radius, Math.hypot(from.x - area.x, from.z - area.z));
    const dx = position.x - area.x;
    const dz = position.z - area.z;
    const distance = Math.hypot(dx, dz);
    if (distance <= limit) return;
    position.x = area.x + (dx / distance) * limit;
    position.z = area.z + (dz / distance) * limit;
    if (this.bodyBlocked()) {
      position.x = from.x;
      position.z = from.z;
    }
    const outward = (velocity.x * dx + velocity.z * dz) / distance;
    if (outward > 0) {
      velocity.x -= (dx / distance) * outward;
      velocity.z -= (dz / distance) * outward;
    }
    this.onAreaLimit?.();
  }

  /** 1軸だけ移動し、通れないセルにめり込んだら押し戻す。しゃがんでいる間と剣の踏み込みでは、床の端から先へ出ない */
  moveAxis(axis, amount) {
    if (amount === 0) return;
    const before = this.position[axis];
    const inputSign = Math.sign(this.moveInput[axis]);
    const blocked = this.pushAxis(axis, amount);
    if ((this.isCrouching || this.stayOnFloor) && this.onGround && this.surfaceAt(this.position.x, this.position.z, this.position.y + 0.3) < this.position.y - (this.config.stepHeight ?? 0.35)) {
      this.position[axis] = before;
      this.velocity[axis] = 0;
    } else if (blocked && inputSign === Math.sign(amount)) this.sideStep(axis, inputSign);
  }

  /** @returns {boolean} 何かに当たって押し戻したか */
  pushAxis(axis, amount) {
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
      if (crosses && this.edgeBlockedAt(lineAxis, line, other - radius + 0.02, other + radius - 0.02, this.position.y, this.stepUp, this.bodyHeight)) {
        this.position[axis] = line - lead - Math.sign(amount) * 0.001;
        if (axis === 'x') this.velocity.x = 0;
        else this.velocity.z = 0;
        return true;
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
        return true;
      }
    }
    return false;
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
    this.knock = null;
    this.lunge = null;
    this.facingAngle = saved.facingAngle ?? Math.PI;
    this.health = saved.health ?? this.maxHealth;
    this.onGround = this.position.y <= this.surfaceAt(this.position.x, this.position.z, this.position.y + 0.3) + 0.01;
    this.peakY = this.position.y;
    this.moveState = PlayerMoveState.NORMAL;
  }
}
