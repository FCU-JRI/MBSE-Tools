/* 探空火箭專案範本
 * 新專案由此複製。內容是示範用的最小模型，請依實際任務修改。
 */
package Project {
    private import ScalarValues::*;
    private import ISQ::*;
    private import SI::*;
    private import JRI::*;

    // ───────── 利害關係人與期望 ─────────
    package Stakeholders {
        part <'STK-001'> '競賽主辦方' : Stakeholder { :>> role = "外部審查與評分"; }
        part <'STK-002'> '指導老師' : Stakeholder { :>> role = "安全與最終核可"; }

        requirement <'EXP-001'> '安全發射與回收' : Expectation {
            doc /* 火箭的發射與回收全程不得危及人員與場地。 */
            subject;
            stakeholder :> Project::Stakeholders::'指導老師';
        }
    }

    // ───────── 需要、目標、目的 ─────────
    package NGOs {
        requirement <'NEED-001'> '到達目標高度' : Need {
            doc /* 團隊需要一枚能把酬載送到目標高度並安全回收的探空火箭。 */
        }
        requirement <'GOAL-001'> '完成年度飛行任務' : Goal {
            doc /* 於本年度完成一次成功的飛行測試。 */
        }
        requirement <'OBJ-001'> '遠地點達 3000 m' : Objective {
            doc /* 火箭遠地點高度達到 3000 m。 */
        }
        #derivation connection { end #derive ::> '完成年度飛行任務'; end #original ::> '到達目標高度'; }
        #derivation connection { end #derive ::> '遠地點達 3000 m'; end #original ::> '完成年度飛行任務'; }

        requirement <'MOE-001'> '遠地點誤差' : MOE {
            doc /* 實際遠地點與目標高度的偏差百分比。 */
        }
        #refinement dependency from '遠地點誤差' to '遠地點達 3000 m';
    }

    // ───────── 性能量度（MOP）與 TPM ─────────
    // MOP 是設計產出、可以量的特性（不寫「應」與門檻），標 #mop 掛在所屬結構上，用細化往上追到 MOE（或上一層的 MOP）。
    // 需求寫的是 MOP 的門檻：需求細化 MOP，數值條件直接引用那個屬性。重點項目再標 #tpm，各審查節點的值到了節點再到 MOP 的右欄填。

    // ───────── 結構 ─────────
    package Structure {
        part def '火箭' :> System {
            #mop attribute apogee : LengthValue;
            #mop #tpm attribute dryMass : MassValue;
            part '推進' : '推進次系統';
            part '航電' : '航電次系統';
            part '回收' : '回收次系統';
        }
        part def '推進次系統' :> Subsystem {
            #mop #tpm attribute totalImpulse : ImpulseValue;
        }
        part def '航電次系統' :> Subsystem;
        part def '回收次系統' :> Subsystem;

        part rocket : '火箭' {
            :>> apogee = 2900 [m];
            :>> dryMass = 18.5 [kg];
            :>> '推進' { :>> totalImpulse = 9200 ['N⋅s']; }
        }
        // MOP 往上追到 MOE：遠地點與乾重直接追到遠地點誤差，總衝量經過遠地點（上一層的 MOP）
        #refinement dependency from '火箭'::apogee to NGOs::'遠地點誤差';
        #refinement dependency from '火箭'::dryMass to NGOs::'遠地點誤差';
        #refinement dependency from '推進次系統'::totalImpulse to '火箭'::apogee;
    }

    // ───────── 行為 ─────────
    package Behavior {
        action '任務' : MissionPhase {
            action '發射' : MissionPhase;
            action '動力飛行' : MissionPhase;
            action '滑行' : MissionPhase;
            action '回收' : MissionPhase;
            first '發射' then '動力飛行';
            first '動力飛行' then '滑行';
            first '滑行' then '回收';
        }

        state <'MODE-001'> '飛行模式' : Mode {
            state '待命' : Mode;
            state '上升' : Mode;
            state '下降' : Mode;
            state '落地' : Mode;
            transition first '待命' then '上升';
            transition first '上升' then '下降';
            transition first '下降' then '落地';
        }
    }

    package UseCases {
        use case <'UC-001'> '執行發射' : UseCase {
            doc /* 發射團隊依發射程序完成架設、點火與發射。 */
            subject;
            actor :> Project::Stakeholders::'指導老師';
        }
        use case <'UC-002'> '尋回火箭' : UseCase {
            doc /* 回收團隊依落點預測與定位訊號尋回火箭。 */
        }
    }

    // ───────── 需求 ─────────
    package Requirements {
        private import Structure::*;

        requirement <'REQ-SYS-001'> '遠地點高度' : SystemRequirement {
            doc /* 火箭應到達 3000 m ± 150 m 的遠地點高度。 */
            subject r : '火箭';
            require constraint { r.apogee >= 2850 [m] and r.apogee <= 3150 [m] }
        }
        #derivation connection { end #derive ::> '遠地點高度'; end #original ::> NGOs::'遠地點達 3000 m'; }
        satisfy '遠地點高度' by rocket;
        #refinement dependency from '遠地點高度' to Structure::'火箭'::apogee;

        requirement <'REQ-SYS-002'> '乾重上限' : SystemRequirement {
            doc /* 火箭乾重應不超過 20 kg。 */
            subject r : '火箭';
            require constraint { r.dryMass <= 20 [kg] }
        }
        #derivation connection { end #derive ::> '乾重上限'; end #original ::> NGOs::'遠地點誤差'; }
        satisfy '乾重上限' by rocket;
        #refinement dependency from '乾重上限' to Structure::'火箭'::dryMass;

        requirement <'REQ-PROP-001'> '總衝量' : SubsystemRequirement {
            doc /* 推進次系統應提供不低於 9000 N·s 的總衝量。 */
            subject p : '推進次系統';
            require constraint { p.totalImpulse >= 9000 ['N⋅s'] }
        }
        #derivation connection { end #derive ::> '總衝量'; end #original ::> '遠地點高度'; }
        satisfy '總衝量' by rocket.'推進';
        #refinement dependency from '總衝量' to Structure::'推進次系統'::totalImpulse;
    }

    // ───────── 驗證 ─────────
    package Verification {
        verification <'VER-001'> '飛行測試遠地點量測' : VerificationEvent {
            doc /* 以飛行電腦氣壓計紀錄遠地點高度。 */
            objective { verify Requirements::'遠地點高度'; }
            @VerificationMethod { kind = VerificationMethodKind::test; }
        }
    }

    // ───────── 風險與安全 ─────────
    package Risks {
        item <'RISK-001'> '降落傘未展開' : Risk {
            :>> failureMode = "降落傘未展開";
            :>> effect = "火箭高速墜落";
            :>> cause = "開傘藥量不足或航電未觸發";
            :>> severity = 5;
            :>> likelihood = 2;
            :>> mitigation = "雙重開傘觸發；地面開傘測試";
            :>> owner = "回收組";
        }
    }
}
