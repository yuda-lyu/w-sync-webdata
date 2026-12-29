//tagKit.mjs: 時間戳值之測試工具


/**
 * 建立於指定次數之序列化才拋錯之時間戳
 *
 * 時間戳於存入前即判定可否以JSON表示(第1次序列化), 不可者不存入; 此值於判定時可表示, 於其後之寫檔(第2次起)才拋錯, 供測試寫檔時之序列化失敗
 *
 * @param {Function} throwIt 輸入拋錯函數
 * @param {Object} [opt={}] 輸入設定物件
 * @param {Array} [opt.at=[2]] 輸入須拋錯之序列化次數陣列, 自1起算
 * @param {String} [opt.value='v'] 輸入不拋錯時之序列化結果
 * @returns {Object} 回傳時間戳物件
 */
function mkFlakyTag(throwIt, opt = {}) {
    let at = opt.at || [2]
    let value = opt.value || 'v'
    let n = 0
    return {
        toJSON: () => {
            n++
            if (at.includes(n)) {
                throwIt()
            }
            return value
        },
    }
}


export {
    mkFlakyTag
}
