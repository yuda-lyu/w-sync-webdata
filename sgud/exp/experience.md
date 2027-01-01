# 累積經驗

本檔為執行工作時特有之累積經驗,留給後續之嘗試、執行與判斷,由agent自行編列、擴充與維護.

格式:每條寫[情境 → 事實(附證據) → 做法],日期一律絕對日期.

較早之章節於 2026-12-30 抽出至下列各檔(只搬移,標題與內容不變),需要時以項次或代號 Grep:

| 檔 | 內容 |
|---|---|
| `experience_test.md` | 〈四、測試與驗收〉E10～E14:指紋測試、共用層之監聽器、下游整合驗收、Node 與瀏覽器之驗法、檔案格式與 lint;〈五、計時器相關之測試〉E15～E22:測試鎖、時序指紋、`debounce`、哨兵、漏清之真實計時器、同步量測、成對變異、`debounce.cancel` |

## 一、前端同步批次與帶 pm 之事件

### E01 批次不可直接 await 原始 pm(2026-10-13 已修)

- 情境:`updateTableTags` 原以 `await Promise.all(原始pm)`,註解「不會有catch」.
- 事實:本套件 README 範例本身就教監聽器失敗時 `pm.reject(err)`.一表 reject 即使批次 reject;w-serv-webdata 前端 `WServWebdataClient.mjs:284` 呼叫時未 await 未 catch,成為 unhandledRejection(Node 下行程 exit 1);`afterUpdateTableTags` 不發;`pollingTableTags` 之 `isPolling` 永不復原(實測連呼 3 次只輪詢 1 次).他表之 getData 與時間戳**不受影響**(提出方建議書「其餘表一併中斷」不成立).
- 做法:批次只等各表「已處理成敗之結算」(恆 resolve);結算鏈末端再接 catch;`updateTableTags`、`pollingTableTags` 整體 try/catch(/finally).

### E02 同表重疊請求不可採「只有最新請求可提交」(2026-10-13)

- 情境:為避免後發先至時時間戳倒退.
- 事實:上層每則推播都帶**全部**同步表之時間戳(w-serv-webdata `WServWebdataServerSync.mjs:71-74`),w-serv-broadcast 前端一輪多則逐則派發(`WServBroadcastClient.mjs:119-123`),所以同表同 tag 之重疊是常態.以請求身分判斷時,同 tag 持續重送下成功回應全被丟棄(審查者實測 15 次請求 0 筆送達;持續推播 2 秒 0 則 getData).
- 做法:單調提交(回應之序號大於該表已提交序號才提交)、只有該表最新請求且該 tag 尚未提交時才報錯、1ms 派發前已被取代者不派發(批次跟隨最新請求)、已派發才被取代者立即結束其批次之等待、批次目標回到已提交 tag 時使進行中之其他 tag 請求失效.

### E03 帶 pm 事件:必終結,但不可吞錯(2026-10-13)

- 事實:
  - 無監聽器或監聽器同步拋錯時 pm 無人結算,批次懸置.
  - 若對帶 pm 事件之 wsemi 通報**一律**抑制,監聽器「先 resolve 再拋錯」時例外完全消失(三位審查之原型皆重現).
  - 原生 Promise 一旦 `pm.resolve(另一個pending promise)`,之後 `pm.reject` 無效(審查者實測),所以「釋放時 reject 所有 pm」不可達.
- 做法:`src/genEmit.mjs` 之 `emitPm` 包裝 `pm.resolve/reject` 同步記錄是否已結算,只在本模組因監聽器拋錯或無人接聽而結算時抑制通報;釋放與逾時以內部完成通道結束等待,不 reject 外部 pm.

### E04 登記表只留各表最新請求(2026-10-13)

- 事實:以集合持有所有進行中 pm 時,監聽器永不結算之 pm 永遠可達(`--expose-gc` 實驗 200/200 可達);原版反而可被回收.改為「各表最新一筆」後 0/200 可達.
- 做法:被取代之請求不再由本套件持有;驗證法為連推 200 次、監聽器以 WeakRef 觀察 pm 而不結算,`globalThis.gc()` 後數可達者.

## 二、派發與事件物件

### E05 方法掛在共用事件物件上,名稱要帶層名(2026-10-13)

- 事實:同一物件被 w-conver-hapi(`ev.stop`,`WConverhpServer.mjs:2226`)、w-serv-broadcast(`getClients`、`getMessages`、`broadcast`、`clearBroadcast`)與本套件掛方法;w-serv-broadcast 之建議書也提議在同一物件加 `dispose()`.取名 `stop` 會覆蓋 w-conver-hapi 之關閉函數.
- 做法:釋放介面取 `clearSync`(對齊 `clearBroadcast`).新增任何掛載方法前,先 grep 各層之 `ev.xxx =`、`instWConverServer.xxx =`、`instWConverClient.xxx =`.

### E06 error 事件之兩種無聲(2026-10-13)

- 事實:eventemitter3 對無監聽者之 `emit('error')` 只回 false(失敗無聲);Node EventEmitter 則拋 `ERR_UNHANDLED_ERROR`.wsemi `evEmit` 之通報路徑呼叫 `ev.listenerCount('error')`(`evEmit.mjs:92`),傳入只有 emit 之物件時會拋錯而只剩 console.
- 做法:本套件自發之 error 二擇一(有監聽者 emit,否則經 `diag` 輸出——2026-10-31 起預設 `console.error('[w-sync-webdata] <固定詞彙>', { errType })`,原為整個內容,見 E23);交給 wsemi 之物件以門面提供 `listenerCount`(不可得時視為有監聽者).

### E07 timer 內派發一律經 wsemi evEmitDelay(2026-10-13 已修)

- 事實:原 `eeEmit` 以 `setTimeout` 包原生 `emit`(前後端各一份),監聽器同步拋錯即成 uncaughtException(Node exit 1).wsemi `evem.mjs:17-18` 明訂此情形應於派發處以 evEmit/evEmitDelay 攔截.
- 做法:收斂為 `src/genEmit.mjs`(小寫開頭,不成為 dist 入口,`toolg/gDistRollup.mjs:9-11` 只取大寫 W 開頭者),保持 1ms 脫勾以維持既有時序.

## 三、伺服端落檔

### E08 o2j 序列化失敗回空字串(2026-10-13 已修)

- 事實:`wsemi/src/o2j.mjs:15` 註明失敗(BigInt、循環參照)回空字串;直接 `writeFileSync` 會把時間戳檔截空且無 error(審查者實測).
- 做法:`o2j(v, false, { returnWithStateAndMsg: true })` 判斷 state,失敗不寫檔、不清待寫旗標、發 error.(2026-11-26 起 wsemi 之失敗訊息為固定詞彙,原因經 `funLog` 取回接為 `cause`,見 E24 與規則帳本 R13.)

### E09 釋放時之落檔要比對檔案仍屬本實體(2026-10-13)

- 事實:若釋放時無條件落檔,「先建新實體、後釋放舊實體」會以舊狀態覆寫新檔(審查者實測).w-serv-webdata 只用 `useInputOnly` 且不讀回檔案,但使用讀檔模式之使用端會因此在重啟後拿到舊時間戳.
- 做法:記住本實體最後寫入之內容,釋放時檔案不存在或內容相同才寫.

## 六、診斷輸出(2026-10-31,syncweb,排程第 158 項)

### E23 無 error 監聽者時之 console 輸出:預設只出固定標籤與安全摘要,wsemi 端另有殘餘站點
- 事實:原 `genEmit.deliver` 於無 error 監聽者時 `console.error('[w-sync-webdata]', msg)`,`msg` 為整個事件內容(`err` 為使用端 `refreshTable`/`refreshTags` 之拒絕值、監聽器拋出值、被拒收之輸入值或含路徑之 fs 錯誤;另有 `tableName`、`timeTag`).夾帶哨兵字串之 14 個站點觸發案,修前 13 個之預設輸出全文含哨兵(第 14 個為序列化失敗,其訊息本無哨兵,後改以 `toJSON` 拋錯夾帶).wsemi `evEmit.mjs:96/101`(監聽器拋錯且無 error 監聽者、或 error 監聽器自身拋錯)與 `debounce.mjs:184`(任務拋出值)亦原樣輸出,屬 wsemi 端,見 `agent-out/syncweb-建議wsemi修正.md`(P1~P4 實證).
- 做法:`genEmit(ev, isCleared, diag)`,`diag = getDiag(opt)`(前後端建構時建);label 取 `msg.msg` 冒號前之固定詞彙(冒號後為表名),safe 為 `diag.brief(msg.err)`,細節 `() => msg`,level `'error'`.不宣告 `safeKeys`(`tableName`、`timeTag` 不入預設輸出).`getDiag(opt)` 自讀 `logDetail`(僅 `true`)與 `funLog`(函數),型別不符視同未給,不另加檢核(本套件 `opt` 慣例為寬鬆回退預設).
- 陷阱:(1) 細節內 fs 錯誤訊息之路徑由 wsemi `getDiag` 之內建樣式遮為 `open '***'`(不須宣告 `paths`),測試之「細節含哨兵」對路徑類站點不成立,改以錯誤代碼(`EISDIR`、`ENOENT`)為標記;(2) 靜態掃描「src 除註解外不呼叫 console」須處理 CRLF(行註解之正則不可以 `$` 錨定行尾,否則 CRLF 之檔其行註解不被剝除而誤報);(3) 先寫「預設輸出不含哨兵」再寫「標籤形狀」斷言,否則修前紅被標籤格式之失配遮住、看不出洩漏本身;(4) 站點測試須讓哨兵同時出現在 `err` 訊息、表名、時間戳(皆為各站點實有之資料),否則某站點之洩漏不被偵測.
- 變異(執行器 `mutate.mjs` 留存於主控任務夾 `dnow/20261031101856/agent-out/syncweb-evidence/`;於 `./tmp/syncweb/m/<id>/` 副本變異不動 src,13 項):M01 還原修正(新測 45 紅、舊 L4/S22 各 1 紅)、M02 標籤不截冒號、M03 safe 之 errType 帶 err 字串、M04 level 改 log、M05 不傳 opt 給 getDiag、M06 不給細節、M07/M08 建構提示回 console.log、M09 移除無監聽者判斷、M10 `emitNow` 不經 `deliver`、M11 新增直接 console、M12 有監聽者時仍輸出、M13 safe 之 errCode 取 err.code 原值——13/13 擊殺,對照 M00 49/49 綠.副本變異法:複製 `src` 與必要測試至副本資料夾,於副本內以 `--no-parallel` 跑 mocha(模組解析向上走到套件根之 `node_modules`,不須連結).
- 下游:w-serv-webdata(唯一直接依賴者)以 `new WSyncWebdataClient(instWConverClient)`(`WServWebdataClient.mjs:287`)與 `new WSyncWebdataServer(instWConverServer, { fpTableTags, genTag })`(`WServWebdataServer.mjs:515`)建立,未傳 `opt`,故升版後其未掛 error 監聽者時之同步錯誤預設為安全摘要(不再含權杖);其自身之 `logDetail`/`funLog` 未轉送給本套件.若轉送,宜包經其自有 `diag`(帶權杖簿遮罩)再交給使用端,不可直接把使用端之 `funLog` 交給本套件(其細節只經 wsemi 內建樣式遮罩,不含該套件之權杖簿).

## 七、wsemi 收嚴回傳值之下游連動(2026-11-26,osw492k,排程第 492 項批 10)

### E24 wsemi 把失敗訊息改為固定詞彙後,原因須經其診斷出口取回,不可再從回傳之 msg 取
- 情境:wsemi 1.9.79 起 `o2j` 序列化失敗之 `msg` 為固定詞彙(`invalid v: must be serializable to JSON`),原生錯誤改經 `opt.logDetail`／`opt.funLog`(預設靜默)交出.本套件 `writeTableTagsCore` 原以 `msg` 組 `can not serialize tableTags: ${msg}`,細節出口失去原因,全庫連動跟跑 `unit-diag` 之 D-S3、F-S3 紅(`detail lost`);預設案 G-S3 不受影響(預設輸出本就只有 `errType`).
- 做法(R13):`o2j(…, { returnWithStateAndMsg: true, funLog: (label, safe, detail) => { cause = detail } })` 取回原因,`new Error(msg, { cause })`.`funLog` 只為取回,**不給 `logDetail`**(給了 wsemi 自行寫 console,事件變兩則;`funLog` 與 `logDetail` 並給時 `funLog` 優先,故只給 `funLog` 即不輸出),**不轉交使用端 `opt.funLog`**(會多收一則 wsemi 之診斷).
- 實測(探測腳本,未留存):`funLog` 之 `detail` 為 `getDiag` 遮罩後之 `Error` 副本(同類別,`message` 保留,`stack` 為字串);`cause` 為 `Error` 之不可列舉自有屬性,故 `JSON.stringify(err)` 為 `{}`(不經 JSON 洩漏),`util.inspect` 呈現 `[cause]: Error: …`——測試之 `dump` 無須改即走到 `cause`;預設輸出 `[ '[w-sync-webdata] writeTableTags catch', { errType: 'Error' } ]` 不含哨兵.
- 陷阱:(1) 「把原因拼進 `Error` 訊息」之變異**不會被預設案 G-S3 擊殺**——預設輸出只取 `errType`／`errCode`(wsemi `getDiagBriefErr`),訊息根本不入,是 wsemi 之防線擋住;能擊殺它的是有 error 監聽者之案(E3、E3b 斷言 `err.message` 不含哨兵).預設案能擊殺的是「原因進入標籤或安全摘要」之變異(M03:拼進事件 `msg`,其冒號前即標籤).驗預設案之鑑別力須用後者.(2) 兩個轉發站點(`writeTableTags`、`clearSync` 之 `eeEmitNow`)共用 core 之錯誤,任一站點重包 `err` 即丟 `cause`,須各有案(E3 與 E3b),只測一個則另一站點之變異存活.(3) 變異於鏡像根(`./tmp/<案名>/mirror`,複製 `src` 與 `test`、不建目錄連結)跑:模組解析自鏡像根向上走到套件根之 `node_modules`,不動 repo 之 `src`;`src` 為 CRLF,錨點之換行須依檔案實際行尾轉換並斷言恰出現一次.

## 八、選項讀取與時間戳檔讀寫(2026-12-22,sy1001)

### E25 計時器選項之舊判定放行超出上限與十六進位字串;改經 `getOptReader`(R14、R10)
- 事實:舊 `ispint`/`cint` 讀 `refreshTimeout`、`pollingDelayTime` 時,`3e9`、`2147483648`、`Infinity`(→ 1.79e308)皆通過,而 Node.js 與瀏覽器對超過 2147483647ms 之計時器改以約 1ms 觸發(`TimeoutOverflowWarning`),故逾時變瞬間、輪詢間隔變約 1ms;`'0x10'` 被讀成 16.`rd.int(key, def, { use: 'timer', min })` 之判定範圍為 `min`~2147483647 之整數或其數字字串(去頭尾空白、`'3e1'` 為 30),其餘取預設.
- 測法:不等真實時間——以攔截全域 `setTimeout`、**只記呼叫者堆疊在 `WSyncWebdataClient.mjs` 之呼叫**(`new Error().stack` 取呼叫者列,避免 mocha 與 wsemi 自己之計時器混入)逐列斷言排程之 ms,再各以一案真實計時器證明超限值「不於 40ms 內觸發、也無 `TimeoutOverflowWarning`」(`process.on('warning')`),假時鐘案證明有效之字串值於 29ms 未逾時、30ms 逾時.
- `getOptReader`:只讀自有屬性(含不可列舉)、每鍵一次、`opt` 非一般物件時一般鍵視為未給、嚴格鍵(`rd.strictPath`)拋 `invalid opt: must be a readable object`;`opt.debug === true` 才警告(格式 `[tag] invalid opt.key: must be <desc>, using default <defDesc>`,同 tag、key 每行程一次,出口 `opt.funLog` 否則 `console.warn`)——**測警告文字須各案用不同之 tag 與 key,否則被去重吃掉**.

### E26 原子寫入(`fsWriteTextAtomic`)之行為、注入法與陷阱(R8)
- 事實(wsemi 1.9.121 實測;1.9.137 實測時前置檢查失敗已改回帶 `code` 之 Error,只有字面不合者仍為說明字串):回傳 `{ success }` 或 `{ error }`,不拋錯;前置檢查失敗(`createParent:false` 且上層資料夾不存在、目標為資料夾或連結)回**說明字串**(`'invalid fp: must be in an existing folder'`、`'invalid fp: must be a file or not exist'`),無 errno、不呼叫 `funLog`;原生失敗(改名 `EPERM`、寫入 `ENOSPC`)回 `Error('operation failed (code EPERM)')`(帶 `.code`),`funLog` 以 `(label, { errType, errCode }, { step: 'commit', err })` 呼叫,**`detail.err` 為原生錯誤、未遮罩**(路徑在內),故接為 `cause` 後只能在 `err.cause` 與細節出口可見.`retries: 1` 改名恰 2 次、實測單次阻塞 64~98ms(名目 50ms),`retries: 2` 約 168ms/3 次;失敗與成功皆不留暫存檔.
- 注入法:wsemi 與本套件共用 `fs` 預設物件,測試暫時改寫 `fs.renameSync`(`EPERM`)、`fs.writeSync`/`fs.writeFileSync`(`ENOSPC`,半截寫)、`fs.readFileSync`(`EACCES`)與 `fs.existsSync`(驗預設路徑),`finally` 還原;斷言舊檔位元組不變、同夾無暫存殘檔、事件恰一則、改名次數.**斷言次數而非牆鐘時間**(阻塞時間隨負載浮動,只留 <1000ms 之 sanity).
- 讀取之邊角(`j2o` 之 `returnWithStateAndMsg`):空字串回錯誤且不呼叫 `funLog`;全空白、BOM 開頭之合法 JSON、半截 JSON 皆回錯誤並呼叫 `funLog`(detail 為 `SyntaxError` 原物件);`null`、`[]`、`'"x"'`、`12`、`true` 回成功(須再以 `isobj` 判純物件);尾端換行無妨.`diag.copy(err)` 只遮頂層 `message` 內之 fs 路徑(→ `***`),巢狀物件不遮.
- 取捨:損壞檔經一則 `error` 事件後被視為 `{}`,`initTableTags` 以新內容覆蓋(R8 規則 6).

### E27 變異執行之判讀與補案(本輪實作時之觀察)
- `rd(key, def, check, desc, defDesc)` 之 `desc`/`defDesc`/`tag` 僅出現於 `opt.debug === true` 之警告文字;全案不開 debug 時對它們之變異必存活,須加「`debug: true` ＋ `funLog` 收集」之案逐字斷言警告全文,才擊殺其變異(已加 `unit-clientOpt`、`unit-serverOpt` 之 D1 案;同理加 S1 案驗「鍵於進入時預取」——getter 內改寫他鍵不影響已取之值).
- 於套件根原位置變異(mutcheck 就地改 `src`)時,「忽略 `opt.fpTableTags`」之變異體會讓測試改寫預設之 `./tableTags.json`——該檔入版控且為 `syncdata.test.mjs` 之讀寫對象,被寫入多餘鍵(如 `A`)後 `syncdata` 全紅、`git status` 出現 `M tableTags.json`.變異跑完(含中止)後必查 `git status` 與 `test/_tmp/`:以 Write 把內容還原成 HEAD 者(本檔無檔尾換行,不用 checkout)、清掉被中止之測試未及 `after` 之 `test/_tmp/<案名>/`,再跑 `syncdata`;真實 `src` 下新測試皆不寫預設檔(以「跑新測試前後 `git status --short tableTags.json` 為空」驗過).
- 變異逾時須分清「卡住」與「慢」:第一輪以 `--test-timeout 180000` 時 18 項逾時(多為變異使等待永不完成之 `await`),重跑以 `--rerun <舊輸出夾> --status survived,timeout --test-timeout 8000 --bail` 轉為擊殺;逾時未處置不得記為擊殺.
- 修前版對拍法:複製修前 `src`、`package.json` 與新測試用之 `test/tools` 至 `./tmp/<案名>/base/`(不建目錄連結,模組解析向上走到套件根之 `node_modules`),`quiet-run --lock --cwd <鏡像根>` 於鏡像根跑新測試,取紅/過名單;「過」者即為釘住現行行為之案,須另列.
- eslint 8:字串一律單引號(含引號之字串改樣板字面值)、`brace-style` 要求 `{` 後各述句分行(單行 `toJSON() { throw … }` 不可).

## 九、重設失效、副本與事件物件判定(2026-12-28,sy1769)

### E28 「重設」類函數之失效須涵蓋四個時點(R15)
- 只清除已提交序號不夠:舊回覆晚到時,該表「尚無提交者」,其序號必大於 0 而被提交.須記下重設當下之最大請求序號,不大於它者一律不提交.
- 四個時點各須一案:請求未派發、已派發未回覆、已提交而 `getData` 尚未派發(派發晚 1ms)、輪詢等待中.第三個最易漏,只在派發當下再判斷一次才擋得住(`genEmit` 之 `emitWhen`).
- 派發當下之判斷只可限制原事件:監聽器於 `getData` 內重設後才拋錯者,其錯誤通報經同一出口,一併擋下即成無聲(Q3b).
- 輪詢以「派發當下」而非「呼叫當下」之重設次數判斷:先呼叫 `pollingTableTags`、同一時刻隨即重設者,`refreshTags` 於重設後才派發,其回覆不舊,應採用.

### E29 以隨機交錯驗不變量(R15 規則 4)
- 作法:固定種子產生重設、更新、輪詢與任意次序回覆之序列,每次交付時斷言「所交付之時間戳為最後一次重設之後所要求者」.改前版本 300 組中 286 組不符,現行 0 組;鑑別力由此證明,不需逐一設計交錯.
- 取內部狀態之觀察法:以空批次之 `beforeUpdateTableTags.oldTableTags` 讀取,讀之前須先等先前批次之事件派發完,否則取到前一批之事件(Q2 曾因此誤紅).

### E30 複製傳入物件後,原以「傳入物件之 setter 或存取器」觸發內部失敗之測試會失效
- C11 與 `unit-diag` C4 原傳入帶唯讀存取器之物件,使提交時寫入失敗;改為複製後,自有存取器被讀成一般值,寫入不再失敗而該站點無人覆蓋.改把唯讀存取器放在原型上(`cloneDeep` 保留原型),該站點仍走得到.

### E31 `iseobj` 不可用來判定「是否為可用之物件」
- `iseobj` 之條件為「至少一個自有可列舉鍵」.方法全在原型、狀態為私有欄位或不可列舉之類別實例因此被判為無效,而被靜默換成新物件,原物件之監聽器收不到任何事件.判定能力(有無所需函數)與判定誤傳(有內容但不合)須分開(R16).

### E32 計時器之起點
- 事件派發晚 1ms(wsemi `evEmitDelay`)時,等待上限若於排程派發前就起,`refreshTimeout: 1` 必先逾時.這不是微任務與計時器之先後問題:監聽器根本尚未被呼叫.起點改為派發當下後,假時鐘案之到期時刻各晚 1ms(T2b、`unit-clientOpt` P1 之 '30' 案).

### E33 新舊對拍之作法
- 同一批固定種子情境分別以改前與現行之 `src` 執行,逐情境比對完整事件序列、觀察事件、時刻(假時鐘)與檔案內容;情境排除本輪刻意修正者.先以改前對改前確認可重現,再於現行複本植入差異(改事件內容、改提交判斷、少發一種事件、改合併優先)確認每種都驗得出來,才採信「0 處不同」.

## 十、時間戳之值、寫檔失敗之重試、輪詢於重設時結束(2026-12-30,sw1874)

### E34 寫檔失敗後之重試須兩件事都對:待寫旗標與檔案基準(R8)
- 只置待寫旗標不夠:`clearSync` 另以「檔案內容是否仍為本實體所知」決定可否寫,初始化之首次寫檔失敗者沒有「最後寫入之內容」,即使待寫仍被當成他實體之檔而略過.
- 基準有三態,不可用同一個 `null` 表示:字串(已知內容)、不存在、不知.「初始化時不存在」而釋放時存在者為他實體所建;「不知」者以寫檔失敗當時之內容為準.
- 兩個機制會互相蓋住:把「初始化讀檔時記下內容」改回去,原本沒有任何案轉紅,因為寫檔失敗時之補記得到同一內容.兩者只在「讀檔後、寫檔失敗前檔案被改寫」與「再次初始化」時才有差別(W2l、W2m).逐項改回之驗證因此不可省,只看整批紅案數看不出這種重疊.

### E35 判定「可否以 JSON 表示」不自寫走訪(R19)
- `JSON.stringify` 之轉換函數逐層收到「經 `toJSON` 之後」之值,而 `this[key]` 為原值:兩者相比即知 `null` 是原本就是,或是由無效 `Date`、`toJSON` 回 `undefined` 等變來.循環參照、BigInt、讀取即拋錯者由它自己拋錯.
- 轉換後才消失者(`Promise`、`Map`、`Set`、`RegExp`、`Error` 皆成為 `{}`)不拋錯,須以內部標籤另判;但無屬性之類別實例轉換後亦為 `{}` 而沒有損失,不可一併拒絕(初稿以「是否為純物件」判定而誤拒,由新舊值對照表發現).

### E36 於入口拒絕後,原以「存入壞值」觸發後段失敗之測試走不到後段
- 寫檔時之序列化失敗原以存入循環參照或拋錯之 `toJSON` 觸發,入口判定後這些值不再存入,該段失敗處理會無人覆蓋.改用第 1 次序列化(判定)成功、第 2 次(寫檔)才拋錯之值(`test/tools/tagKit.mjs` 之 `mkFlakyTag`).改後須確認該案仍走到原站點(斷言 `msg` 為寫檔站點者),而非改斷言遷就.

### E37 可提前結束之等待以「一個物件」表示,不用多個旗標(R9)
- 原輪詢以忙碌旗標、等待通道、延遲計時器、延遲結束函數、重設次數五個變數表示,重設時只使回覆失效而忙碌旗標仍在,隨即再輪詢者被直接返回.改為每次輪詢一個物件(計時器、完成通道、階段),結束即把 `polling` 設為 `null`;舊者於每次等待之後以 `polling !== me` 自行返回,finally 只清除自己.
- 各階段(等待回覆、等待各表、強制延遲)與「回覆已到而尚未採用」各須一案;「尚未送出」者不結束.

### E38 lodash `merge` 不適合合併「以鍵為單位取代」之物件
- 它逐層合併物件與陣列,又原樣沿用 `Date` 之參照,值為物件時同時有「留下舊欄位」與「共用參照」兩個問題,而字串時間戳之測試完全看不出.以物件展開合併後,字串時間戳之鍵序與內容不變(M2b 與新舊對拍).

### E39 本輪變異驗證之觀察
- 存活 4 項同在 `refreshState` 事件之 `oldTableTags`、`newTableTags`:既有案只斷言該事件之次數與 `needToRefresh`,內容從未驗過.同一批次之三種事件應以一案逐則比對全部內容(X6).
- 執行順序影響耗時:加 `--bail` 時依所列測試檔之次序逐檔執行,把快而直接對應改動之檔列在前面;前端計時器類之變異另受「測試結束時計時器須回到原值」之檢查拖慢,每項約 14 秒.
- 等價之證據以加哨兵之自訂變異一次成立:同時拿掉數個同性質之初值,並於其後輸出固定字樣,測試全過而字樣出現,即證明走到該處且無差別.

## 十一、合併推播之上限、JSON 會丟棄之鍵(2026-12-31,js1982)

### E40 判定「有無會消失之內容」須看原物件,不能只看複本(R19)
- wsemi `cloneData` 複製陣列時只取各索引,索引以外之鍵與 Symbol 鍵於複製後即不存在;原寫法先複製再判定,判定永遠通過而內容已遺失.改為於複製當下就原物件判定.
- 判定與複製分兩次走訪者,存取器會被讀兩次而可能得不同之值;故併為一次走訪(`cloneDeepWith` 之自訂函數內判定),以「存取器只讀一次」之案(J4)釘住.
- 物件之不可列舉鍵不計:`Object.keys`、物件展開與 JSON 皆不含它,使用端之類別以它存內部資料者不少,一併拒絕會誤擋.

### E41 於合併窗口之外加上限,不另設計時器(R21)
- 以「下一次更新到達時檢查已過多久」執行即足夠:沒有新更新時,原窗口自會屆滿.另設計時器者多一個須於釋放、重新起算、回調內再更新時清除之資源.
- 起算時刻須在通知觀察回調**之前**清除:回調內可能再次更新,此時若仍視為已達上限,會於回調內再次執行.
- 兩種觸發之 `flush` 事件皆須先通知再推播,回調內之更新才會含於該次推播;只有一種先通知者,兩種觸發之內容即不同(S29f 三案).
- 隨機對拍時避開 201～210 毫秒之更新間隔:wsemi `debounce` 每 10 毫秒偵測一次,此範圍內窗口是否屆滿取決於偵測之相位.要驗窗口之確切長度者,自第 1 次更新起以 10 毫秒之格線算出偵測時刻(S29j:第 2 次更新於第 9 毫秒者,第 210 毫秒執行;於第 10 毫秒者,第 220 毫秒執行);更新都落在格線上時,窗口 200 與 201 毫秒分不出來.

### E42 變異檢查按「行範圍配對應之測試檔」分組跑
- 兩個測試檔一起給時,工具之單一行程模式只取其一,其餘變異逐項另起行程複驗,每項約 40 秒;以 `--at <檔:行-行>` 分成推播類與 JSON 判定類,各配一個測試檔後,每項約 10 秒.
- 工具不產生「刪除指派」之變異;靠清除狀態變數才成立之行為(`waiting = null` 四處)須另以逐一刪除驗證.

## 十二、時間戳檔之路徑於建構當下定案(2027-01-01,pm2096)

### E43 先轉絕對路徑再交給寫檔函數,會使其字面檢查失效(R22)
- 寫檔函數(wsemi `fsWriteTextAtomic`)依字面拒收最末段為 `.`、`..` 等之路徑;`fsGetAbsPath` 於 Windows 以 `path.resolve` 正規化,轉換後字面已合格:`tags.json/.` 成為 `tags.json`,`\\a` 成為磁碟根之檔案,原本拒寫者變成會寫入.只加一行轉換而只測一般相對路徑者看不出來;以 67 種路徑寫法新舊對拍才發現.
- 作法為於轉換前以原字串作同一判定(`fsChkFileTarget` 之 `atomic`、`returnDetail`,`code` 為 `null` 者即字面不合),只記說明字串.不保留原字串供寫檔時使用:其後只要有一處誤用它,即回到依呼叫當時之工作目錄解析.
- 只可記字面不合者.連同「目標為資料夾」「上層資料夾不存在」一併記下,會把建構當時之狀態當成永久失敗(H6);其錯誤訊息與寫檔時判定者相同,只看訊息之測試分不出來.
- 修前之 `clearSync` 於切換後不落檔而無 error:它先比對檔案內容是否仍為本實體所知者,讀到他處之同名檔即判為已由他實體改寫.靜默不作用者須斷言檔案內容,不能只看有無 error.
- 工作目錄為整個行程共用,切換之測試一律另起子行程.可能落在磁碟根或他磁碟之寫法(`\\a`、`C:`、`/x.json`)只以記錄用之替身驗.
- 兩個行程同時以同一暫存夾執行同一測試檔時,一方之 `before` 會刪掉另一方之夾具而得 `ENOENT`;重跑須用不同之工作目錄.
