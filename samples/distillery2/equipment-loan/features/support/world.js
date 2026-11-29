// シナリオごとの World (ADR 0006)。直前の API の応答は this.response に入れる
import { setDefaultTimeout, setWorldConstructor, World } from '@cucumber/cucumber';

// 1 つの step と hook の制限時間。Before の hook が DB の用意・移行・API の起動を回すので、既定の 5 秒より長くする
setDefaultTimeout(60_000);

export class ScenarioWorld extends World {
  constructor(options) {
    super(options);
    /** @type {{ status: number, body: any, headers: Headers } | null} 直前の apiRequest の戻り値 */
    this.response = null;
    /** @type {import('playwright').Page | null} 直前の openPage の戻り値 */
    this.page = null;
  }
}

setWorldConstructor(ScenarioWorld);
