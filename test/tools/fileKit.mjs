//fileKit.mjs: 時間戳檔讀寫失敗之測試工具, 暫時替換fs之函數, 只對指定檔生效, 其餘照常; 用畢須呼叫restore
import fs from 'fs'
import path from 'path'


/**
 * 令fs.readFileSync於讀指定檔時拋錯(模擬檔案存在但無法讀取, 如權限不足)
 *
 * @param {String} fp 輸入檔案路徑
 * @param {String} [code='EACCES'] 輸入錯誤代碼
 * @param {Number} [times=1] 輸入拋錯次數, 之後照常讀取; Infinity代表每次皆拋錯
 * @returns {Object} 回傳{ hits, restore }, hits()為已拋錯次數
 */
function injectRead(fp, code = 'EACCES', times = 1) {
    let orig = fs.readFileSync
    let target = path.resolve(fp)
    let hits = 0
    fs.readFileSync = function(f, ...args) {
        if (hits < times && typeof f === 'string' && path.resolve(f) === target) {
            hits++
            let err = new Error(`${code}: permission denied, open '${target}'`)
            err.code = code
            throw err
        }
        return orig.call(this, f, ...args)
    }
    return {
        hits: () => hits,
        restore: () => {
            fs.readFileSync = orig
        },
    }
}


/**
 * 令fs.renameSync於目標為指定檔時拋錯(模擬Windows下目標被他行程開著之占用), 並記錄呼叫次數
 *
 * @param {String} fp 輸入檔案路徑
 * @param {String} [code='EPERM'] 輸入錯誤代碼
 * @param {Function} [onCall=()=>{}] 輸入各次拋錯之前呼叫之函數, 供模擬其時檔案由他實體改寫
 * @returns {Object} 回傳{ calls, restore }, calls為各次呼叫之目標路徑陣列
 */
function injectRename(fp, code = 'EPERM', onCall = () => {}) {
    let orig = fs.renameSync
    let target = path.resolve(fp)
    let calls = []
    fs.renameSync = function(from, to, ...args) {
        if (path.resolve(String(to)) === target) {
            calls.push(String(to))
            onCall()
            let err = new Error(`${code}: operation not permitted, rename '${from}' -> '${to}'`)
            err.code = code
            throw err
        }
        return orig.call(this, from, to, ...args)
    }
    return {
        calls,
        restore: () => {
            fs.renameSync = orig
        },
    }
}


export {
    injectRead,
    injectRename
}
