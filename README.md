# JRI MBSE Tools

噴射推進研究社（JRI）的系統工程網頁工具。模型以 SysML v2 文字語法儲存，框架依 NASA-HDBK-1009A，流程與簽核依 AEAS-EXB-REG-1001。需求規格見 [docs/SPEC.md](docs/SPEC.md)。

## 功能

- **建模**：引導式新增／修改／刪除（附白話解說），或直接編輯完整 SysML v2 原始碼；有錯誤不會儲存。表格頁也能直接新增元素、連上或解除關係，新增的元素和它的關係是同一個提交。
- **圖**：結構分解（BDD）、內部連接（IBD）、需求追溯、使用案例、活動、狀態機。由模型自動產生，可拖拉版面、拉線建立關係，可匯出 PNG／SVG。
- **節點**：計畫提案、MDR、PDR、CDR、TRR、FRR、異常審查、計畫收束。每個節點列出要完成的事並自動檢查。
- **簽核**：簽核人與職級取自登入身分，權限依 AEAS Table 3；核可時打基線標籤。
- **追溯與判定**：需求的來源、滿足者、驗證事件一覽；數值條件帶單位自動判定。
- **模擬**：RocketPy 飛行模擬，結果可寫回模型屬性讓需求重新判定；OpenRocket `.ork` 幾何匯入與匯出。
- **時程**：甘特圖（AEAS 欄位，優先級 P0–P5 依職級限制）、成本、人員。
- **版本**：每次儲存自動提交並推送 GitHub，GitHub 上的新提交（例如在 GitHub 合併的 PR）也會接回來；分支審查與合併；分支可以像 main 一樣完整開啟、瀏覽與編輯；基線比較。
- **匯出**：Excel 表格、審查報告（可列印成 PDF 的網頁版與 Word）。
- **共用元件庫**：跨專案共用的元件（以航電為主）。

## 畫面

專案內上方 6 個分頁，版本在右上角按鈕：

| 分頁 | 內容 |
|---|---|
| 首頁 | 專案總覽儀表，點各區塊到對應頁 |
| 流程 | 16 步指南 |
| 模型 | 圖與編輯工具；左欄篩選、圖依種類、模型元素；右上「</> 原始碼」打開下方原始碼抽屜；右欄只在選取時顯示 |
| 表格 | 需求矩陣與推導鏈、FMEA、來源文件、各類別元素清單；匯出 Excel、列印／PDF。需求矩陣的上層／滿足者／驗證格可以按 ＋ 連到現有的或新增一個（帶著關係），各表最下面有新增列 |
| 分析 | 飛行模擬、推力曲線、寫回模型、`.ork` |
| 專案管理 | 審查節點（報告、簽核）、里程碑路徑、甘特圖、成本、人員 |
| 右上版本按鈕 | GitHub 同步、分支審查與合併、基線比較、修改紀錄 |

程式結構：`web/src/App.tsx` 只負責導覽，每頁在 `web/src/pages/*.tsx`（各自的 CSS 同名放在旁邊）；伺服器 API 依功能拆在 `server/routes/*.ts`，`server/index.ts` 只放共用中介層與啟動。

## 框架定義

JRI 的系統工程流程寫成資料：`framework/jri.json`（7 層、共用的設計迴圈、卡點、角色、專案可調參數、需要的 SysML 元素）。`server/framework.ts` 讀檔並檢查前後一致，`npm test` 會跑這個檢查。改流程改這份檔案，不改程式；目前還沒有接上流程頁與卡點。

功能清單：`framework/functions.json`（每個功能的位置、API、讀寫的資料、狀態、依據、驗收方式、跨頁流程）。`npm test` 會檢查框架的每個迴圈步驟與貫穿全程項目都有功能對應。

## 存取

| 來源 | 連接埠 | 身分 |
|---|---|---|
| 這台電腦本機 | 8787 | 管理員 |
| Tailscale 私人網路（`tailscale serve`） | 8787 | 設定檔中的 Tailscale 帳號為管理員；其餘依成員名單 |
| 公開網址（`tailscale funnel`） | 8788 | 必須用 Google 登入（email 需在成員名單內；GitHub 登入為第二選項），或持有唯讀連結 |

公開埠不信任任何代理標頭。成員名單、加入申請、唯讀連結、登入設定都在「管理」頁。Google 登入的設定步驟見 [docs/GOOGLE-LOGIN.md](docs/GOOGLE-LOGIN.md)。

## 開發

需要 Node.js 24 以上與 Git。模擬另需 Python 3.12。

```bash
npm install
npm run dev
```

```bash
npm test
```

模擬測試需要 `JRI_PYTHON` 指向裝有 RocketPy 的 Python，否則略過。

## 部署（Windows）

程式放在固定資料夾（例如 `D:\JRI MBSE Server`），資料放在 `JRI_HOME`（預設 `D:\JRI MBSE Data`）。

```powershell
powershell -ExecutionPolicy Bypass -File scripts\setup-python.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File scripts\install-service.ps1
```

`install-service.ps1` 註冊登入時自動啟動的排程工作，伺服器結束會自動重啟。更新版本用 `scripts\deploy.ps1`。紀錄在 `JRI_HOME\logs`。

## 結構

- `server/`：後端。`engine.ts` 呼叫 OpenSysML 解析，`extract.ts` 歸類元素，`gates.ts` 節點檢查，`edits.ts` 把操作轉成 SysML 文字，`auth.ts` 身分與權限，`versions.ts` 分支與基線，`pm.ts` 專案管理，`sim.ts` 模擬，`report.ts` 報告。
- `web/`：前端（React），介面依 Focus App Design System。
- `library/JRI.sysml`：JRI 元模型庫。
- `sim/run_sim.py`：RocketPy 模擬腳本。
- `templates/`：新專案的範本模型與給 Claude 的說明。

## 已知限制

- Google 登入需要管理員先在 Google Cloud Console 建立 OAuth 用戶端並填入 Client ID 與 secret（見 [docs/GOOGLE-LOGIN.md](docs/GOOGLE-LOGIN.md)）。GitHub 登入為第二選項，要另建 OAuth App。
- 專案的 GitHub 儲存庫：在「管理 → 專案儲存庫」開啟自動建立後，新增專案時會用 GitHub CLI 建立 `擁有者/專案代號` 並設為推送目標。執行網站的帳號要先 `gh auth login`（登入該擁有者）並 `gh auth setup-git`；未開啟時要先手動建立，再到「版本」頁填網址。
- 分支：在網頁上開啟過的分支會在 `JRI_HOME/branches` 留一份工作目錄，工具目前不會刪除分支。時程、版面等資料檔會逐欄位自動合併。模型檔（`.sysml`）兩邊改到同一段時，只有「一邊只刪了內容，另一邊也刪了同樣內容並另有修改」會自動解決（記在提交訊息裡）；其餘情況不猜，需由分支作者在自己的電腦上解決。
- 衍生、細化、驗證方法用 SysML v2 標準庫的寫法。舊寫法的模型在開啟時自動轉換，由工具單獨提交一筆；認不得的形狀（有名字或帶主體的 `#derive dependency`）不會轉換，要到模型頁的「原始碼」抽屜手動改。一般追溯（`#trace`）與 TPM（`#tpm`）標準庫沒有對應，仍是 JRI 自訂的標記。
- 「期望是誰提的」「誰參與使用案例」用 SysML v2 內建的 `stakeholder`、`actor`，寫在期望與使用案例的主體裡，前面會補一個不具名的 `subject;`（解析器要求 subject 在最前面）。原本用 `#trace` 相依表示的會在開啟時自動改寫；改寫後元素或關係有任何不同就放棄，維持原樣。同一位利害關係人在一張圖上只畫一個節點，規範的畫法是每個參數各一個節點，這一點沒有照做。
- Word 報告不含圖；含圖請用網頁版列印成 PDF。
- `.ork` 匯入只讀幾何（鼻錐、箭體、梯形尾翼、降落傘），質量與引擎需手動填。匯出的 `.ork` 尚未在 OpenRocket 實際開啟驗證。
- 模擬為標準大氣、無風。
- 相依套件 `glob`／`minimatch` 有中度警告，來自解析器選用的下載驗證元件，沒有修正版；它們不處理使用者輸入。
- 排程工作在使用者登入後才啟動；電腦重開機後需登入 Windows。
