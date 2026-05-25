// 引入 Firebase SDK 模組
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-app.js";
import { getFirestore, collection, addDoc, onSnapshot, query, where, orderBy, doc, updateDoc, setDoc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.0/firebase-firestore.js";

// ⚠️ 請在此處替換成你自己在 Firebase 申請到的金鑰配置！
const firebaseConfig = {
    apiKey: "YOUR_API_KEY",
    authDomain: "YOUR_PROJECT_ID.firebaseapp.com",
    projectId: "YOUR_PROJECT_ID",
    storageBucket: "YOUR_PROJECT_ID.appspot.com",
    messagingSenderId: "YOUR_SENDER_ID",
    appId: "YOUR_APP_ID"
};

// 初始化 Firebase 與 Firestore 資料庫
const app = initializeApp(firebaseConfig);
const db = getFirestore(app);

// 當前登入者狀態
let currentUser = {
    familyId: '',
    username: '',
    role: ''
};

// 解除雲端即時監聽用的變數
let unsubscribeAccount = null;
let unsubscribeTransactions = null;

// 將登入邏輯綁定到 window 全域，讓 HTML 按紐點擊得到
window.handleLogin = function() {
    const familyId = document.getElementById('loginFamilyId').value.trim().toLowerCase();
    const username = document.getElementById('loginUsername').value.trim();
    const role = document.getElementById('loginRole').value;

    if (!familyId || !username) {
        alert('請填寫所有欄位！');
        return;
    }

    currentUser = { familyId, username, role };

    // 切換顯示介面
    document.getElementById('loginScreen').classList.add('hidden');
    document.getElementById('mainScreen').classList.remove('hidden');
    
    document.getElementById('welcomeText').innerText = `你好，${username} 👋`;
    document.getElementById('userInfoDisplay').innerText = `家庭代號：${familyId} | 身分：${role === 'child' ? '小孩' : '家長'}`;

    // 啟動雲端即時監聽
    startCloudListening();
}

window.handleLogout = function() {
    // 停止監聽，避免浪費雲端流量
    if (unsubscribeAccount) unsubscribeAccount();
    if (unsubscribeTransactions) unsubscribeTransactions();

    document.getElementById('loginScreen').classList.remove('hidden');
    document.getElementById('mainScreen').classList.add('hidden');
    document.getElementById('childSection').classList.add('hidden');
    document.getElementById('parentSection').classList.add('hidden');
}

// 核心：開啟雲端即時監聽（這就是遠端看得到的秘密）
function startCloudListening() {
    // 1. 監聽該家庭的「錢包餘額與門檻」
    const accountDocRef = doc(db, "accounts", currentUser.familyId);
    
    unsubscribeAccount = onSnapshot(accountDocRef, async (docSnap) => {
        let accountData;
        if (!docSnap.exists()) {
            // 如果這個家庭是第一次創建，初始化雲端錢包
            accountData = { balance: 1000, threshold: 200 };
            await setDoc(accountDocRef, accountData);
        } else {
            accountData = docSnap.data();
        }
        
        // 即時更新畫面的餘額
        updateBalanceUI(accountData.balance, accountData.threshold);
    });

    // 2. 監聽該家庭的「記帳明細列表」(依時間排序)
    const q = query(
        collection(db, "transactions"), 
        where("familyId", "==", currentUser.familyId),
        orderBy("timestamp", "desc")
    );

    unsubscribeTransactions = onSnapshot(q, (querySnapshot) => {
        const transactions = [];
        querySnapshot.forEach((doc) => {
            transactions.push({ id: doc.id, ...doc.data() });
        });

        // 根據目前登入身分，渲染對應的畫面
        if (currentUser.role === 'child') {
            document.getElementById('childSection').classList.remove('hidden');
            renderChildList(transactions);
        } else {
            document.getElementById('parentSection').classList.remove('hidden');
            renderParentLists(transactions);
        }
    });
}

// 更新餘額與警示 UI
function updateBalanceUI(balance, threshold) {
    document.getElementById('balanceAmount').innerText = balance;
    const alertBanner = document.getElementById('lowBalanceAlert');
    
    if (balance <= threshold) {
        alertBanner.classList.remove('hidden');
    } else {
        alertBanner.classList.add('hidden');
    }

    // 如果是家長，順便把控制台輸入框更新為目前最新的雲端數值
    if (currentUser.role === 'parent') {
        if (document.activeElement !== document.getElementById('setBalanceInput')) {
            document.getElementById('setBalanceInput').value = balance;
        }
        if (document.activeElement !== document.getElementById('setThresholdInput')) {
            document.getElementById('setThresholdInput').value = threshold;
        }
    }
}

// 小孩：送出記帳資料到雲端
const form = document.getElementById('transactionForm');
form.addEventListener('submit', async function(e) {
    e.preventDefault();
    
    const amount = parseInt(document.getElementById('amount').value);
    const category = document.getElementById('category').value;
    const note = document.getElementById('note').value;
    const today = new Date().toISOString().split('T')[0];

    try {
        // 1. 寫入記帳明細至雲端
        await addDoc(collection(db, "transactions"), {
            familyId: currentUser.familyId,
            childName: currentUser.username,
            amount: amount,
            category: category,
            note: note,
            date: today,
            status: 'pending', // 預設待審核
            timestamp: Date.now()
        });

        // 2. 先行扣除雲端錢包餘額
        const accountDocRef = doc(db, "accounts", currentUser.familyId);
        const docSnap = await getDoc(accountDocRef);
        if (docSnap.exists()) {
            const currentBalance = docSnap.data().balance;
            await updateDoc(accountDocRef, {
                balance: currentBalance - amount
            });
        }

        form.reset();
        alert('成功上傳雲端！已通知父母審核。');
    } catch (error) {
        console.error("寫入錯誤", error);
        alert('連線失敗，請檢查 Firebase 配置！');
    }
});

// 小孩：渲染歷史明細
function renderChildList(transactions) {
    const listEl = document.getElementById('childLogList');
    listEl.innerHTML = '';
    transactions.forEach(tx => {
        let statusText = tx.status === 'pending' ? '待審核' : (tx.status === 'approved' ? '已通過' : '被駁回');
        listEl.innerHTML += `
            <li class="log-item">
                <div>
                    <strong>[${tx.category}]</strong> $${tx.amount} - ${tx.note}
                    <small>記錄者: ${tx.childName} (${tx.date})</small>
                </div>
                <span class="badge ${tx.status}">${statusText}</span>
            </li>
        `;
    });
}

// 家長：渲染控制台與審核區
function renderParentLists(transactions) {
    const pendingListEl = document.getElementById('parentPendingList');
    const historyListEl = document.getElementById('parentHistoryList');
    pendingListEl.innerHTML = '';
    historyListEl.innerHTML = '';

    transactions.forEach(tx => {
        let statusText = tx.status === 'pending' ? '待審核' : (tx.status === 'approved' ? '已通過' : '被駁回');
        
        // 渲染總表
        historyListEl.innerHTML += `
            <li class="log-item">
                <div>
                    <strong>[${tx.category}]</strong> $${tx.amount} - ${tx.note}
                    <small>記錄者: ${tx.childName} (${tx.date})</small>
                </div>
                <span class="badge ${tx.status}">${statusText}</span>
            </li>
        `;

        // 渲染待審核項目
        if (tx.status === 'pending') {
            pendingListEl.innerHTML += `
                <li class="log-item">
                    <div><strong>${tx.childName} 申請：</strong>[${tx.category}] $${tx.amount} (${tx.note})</div>
                    <div>
                        <button class="btn-approve" onclick="handleReview('${tx.id}', 'approved')">核准</button>
                        <button class="btn-reject" onclick="handleReview('${tx.id}', 'rejected', ${tx.amount})">駁回</button>
                    </div>
                </li>
            `;
        }
    });
}

// 家長：核准或駁回
window.handleReview = async function(txId, newStatus, amount = 0) {
    try {
        // 1. 更新該筆帳目的雲端狀態
        const txDocRef = doc(db, "transactions", txId);
        await updateDoc(txDocRef, { status: newStatus });

        // 2. 如果是「駁回」，要把錢還給雲端錢包
        if (newStatus === 'rejected') {
            const accountDocRef = doc(db, "accounts", currentUser.familyId);
            const docSnap = await getDoc(accountDocRef);
            if (docSnap.exists()) {
                const currentBalance = docSnap.data().balance;
                await updateDoc(accountDocRef, { balance: currentBalance + amount });
            }
        }
    } catch (e) {
        console.error(e);
    }
}

// 家長：修改設定
window.saveParentSettings = async function() {
    const newBalance = parseInt(document.getElementById('setBalanceInput').value);
    const newThreshold = parseInt(document.getElementById('setThresholdInput').value);

    try {
        const accountDocRef = doc(db, "accounts", currentUser.familyId);
        await updateDoc(accountDocRef, {
            balance: newBalance,
            threshold: newThreshold
        });
        alert('雲端設定已同步更新！');
    } catch (e) {
        console.error(e);
    }
}