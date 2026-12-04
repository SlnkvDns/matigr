# Задачи Results

Актуализация 26 октября 2026 года: первоначальная реализация завершена, все задачи этого документа выполнены. Одобрение от 23 октября 2026 года сохраняется. Проверенные результаты и оставшиеся ограничения — в [текущей сводке](../../implementation/progress.md), подробные шаги — в [архиве MVP](../../implementation/progress-mvp-2026-10-24.md).

Статус: **одобрены пользователем 23 октября 2026 года** вместе с планами и задачами двух других сервисов. Все задачи первоначальной реализации завершены. Основания — [plan.md](plan.md), [одобренная спецификация](spec.md), [общие контракты/V0–V6](../../architecture/implementation-contracts.md).

Зависимости — глобальные IDs: [Checking](../001-checking/tasks.md), [Appeals](../003-appeals/tasks.md). Веха MVP-REVIEW пройдена; повторное одобрение планов не требуется. T02–T04 и отдельный pending status/пустая сумма=0 приняты вместе с планами; конкретные значения Q09 позже явно согласованы пользователем при поручении реализации: 10/20 целых баллов, строки JSON ([профиль](../../architecture/runtime-baseline.md)). Эксплуатационные параметры остаются открытыми. CI не фиксирует произвольные значения как бизнес-правило. Shell/Compose/auth fixtures — единственные общие из Checking.

## Инфраструктура

| ID | Сценарий | Зависимости | Работа и проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-INF-01 | V0 | MVP-REVIEW, CHK-INF-01, CHK-INF-02, CHK-INF-03, CHK-INF-04 | **Выполнена 23 октября 2026 года**, см. [журнал](../../implementation/progress.md). Создать четыре проекта Results и test projects, подключить только results_db к Compose, migrations/readiness и локальные команды/CI. Проверка: build/architecture references, отдельные credentials/volume, согласованный fixture manifest, нет доступа к чужим БД | Выполнена |

## Backend

| ID | Сценарий | Зависимости | Работа и проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-BE-01 | V1/V4 | RES-INF-01 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Реализовать TeamTaskResult/Publication/EvaluationReceipt и чистые scoring/CAS/no-op policies. Проверка: binary→фиксированные баллы, отсутствие результата отдельно, неизменный cost и Published source при no-op | Выполнена |
| RES-BE-02 | V1 | RES-BE-01, CHK-INF-04 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Создать миграции unique result/evaluation/publication, snapshots/inbox/outbox/diagnostics и идемпотентный seed roster/rules. Проверка: checksum/version mismatch не меняет стоимость; тип баллов и JSON точны по принятому Q09/T07 | Выполнена |
| RES-BE-03 | V1 | RES-BE-02, RES-INT-01 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Реализовать первичный ApplyCheckCompleted: receipt до CAS expected=0, lock порядка снимка/результата, публикация/acknowledgement одним commit, конфликт второго Initial. Проверка: rollback не оставляет частичного результата, один checkId не применяется повторно; маршрут Appeal подключается отдельно | Выполнена |
| RES-BE-04 | V1/V3 | RES-BE-03, RES-INT-01 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Реализовать anonymous standings, private team results и internal appeal-basis. Snapshot query читает одну согласованную версию и вычисляет sum/dense rank; internal GET проверяет expected version/доверенный service. Проверка: все маршруты/DTO/errors совпадают с контрактом | Выполнена |
| RES-BE-05 | V1/V6 | RES-BE-04 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Первоначальный SSE обновлён 22 ноября до WebSocket со снимками, кэшем и общим слушателем на реплику | Выполнена |
| RES-BE-06 | V3/V4 | RES-BE-03 | Добавить применение Appeal: проверку immutable basis/версии, замену вклада, changed/no-op receipts и постоянный reject без rebasing. Проверка: no-op сохраняет источник/публикацию, SeniorEscalation передаёт actual lineage; V1 не ждёт этого маршрута | Выполнена |

## Интеграция

| ID | Сценарий | Зависимости | Работа и проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-INT-01 | V0 | RES-INF-01, CHK-INT-01 | **Выполнена 23 октября 2026 года**, см. [журнал](../../implementation/progress.md). Опубликованы Results OpenAPI, consumer schema CheckCompleted и producer schemas Applied/Rejected с fixtures и проверками. В контракте один internal basis endpoint, исходная/итоговая publicationId различаются, kind/origin/selected/actual/escalation проверяются; Applied receipt обязателен и при no-op | Выполнена |
| RES-INT-02 | V1/V4 | RES-BE-03, RES-INT-01, CHK-INT-02 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Подключить собственные broker consumer/outbox/inbox/receipts, defer отсутствующих зависимостей и карантин. Проверка: durable маршрут своей копии CheckCompleted, ack только после commit; Initial conflicts наблюдаемы без внешнего consumer; метрики/trace IDs | Выполнена |
| RES-INT-03 | V3/V5 | RES-INT-02, RES-BE-06, APL-INT-01, CHK-INT-01 | Provider/consumer tests с Checking/Appeals для сообщений и HTTP основания, negative fixtures и схемы версии. Проверка: Applied достаточен для закрытия до Checking facts; Changed=false не меняет publication source; raw receipt не выходит в public DTO | Выполнена |

## Frontend

| ID | Сценарий | Зависимости | Работа и проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-FE-01 | V1 | CHK-FE-01, RES-BE-04 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Добавить results feature: анонимная таблица всех команд/задач, score/status/total/dense rank по DTO. Проверка component tests: равные места, pending не равен Incorrect, браузер не определяет итоговые баллы/места | Выполнена |
| RES-FE-02 | V1/V6 | RES-FE-01, RES-BE-05 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). С 22 ноября клиент применяет снимки из WebSocket и сверяется условным GET при потере канала | Выполнена |
| RES-FE-03 | V3 | RES-FE-01, CHK-FE-02, RES-BE-04 | Добавить личные результаты и передачу resultId/expectedResultVersion в appeals route, без локальной выдачи права. Проверка: смена subject очищает private кэш; отображается ожидание результата, недоступные поля не попадают в публичную таблицу | Выполнена |

## Unit-тестирование

| ID | Сценарий | Зависимости | Проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-UT-01 | V1/V4 | RES-BE-01 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Scoring Correct/Incorrect/no result, замена вместо инкремента, no-op/новый outcome при равном score, immutable cost. RS-A01–03/06/07/22/31 | Выполнена |
| RES-UT-02 | V1/V4 | RES-BE-01 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Ранжирование отдельных сумм/равных групп 1,1,2, слияние/разделение групп и изменение мест нескольких команд; отсутствие tie-break. RS-A18/20/24/25. Если авторитетный rank вычисляется SQL, те же case-наборы проверяются на SQL в RES-IT-03, не создаётся второй production алгоритм ради unit | Выполнена |

## Integration-тестирование

| ID | Сценарий | Зависимости | Проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-IT-01 | V1 | RES-BE-03, RES-UT-01, RES-UT-02 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). Настоящая PostgreSQL: duplicate check/new message, два Initial, чужой solution, две задачи одной команды одновременно, history/snapshot commit/rollback. RS-A04/05/09/13–15/17/23; no-op/stale Appeal проверяются отдельно | Выполнена |
| RES-IT-02 | V1/V6 | RES-INT-02, RES-IT-01 | Broker/host failures первичного результата до/после commit/ack/confirm, unavailable scoring dependency→defer→redrive, poison schema, idempotent receipts и Published snapshot после Applied. RS-A09/10/16/17/26/29/30; нет фиктивного 0/успеха | Выполнена |
| RES-IT-03 | V1/V3/V4 | RES-BE-04, RES-INT-02, CHK-BE-04, RES-IT-01 | **Выполнена 24 октября 2026 года**, см. [журнал](../../implementation/progress.md). HTTP auth/public-field allowlist/internal basis errors и consistent snapshot под конкурирующими commit; реальные SQL dense ranks и team/table equality. RS-A13/14/18–21/23–26/31; чужая команда не получает private данные | Выполнена |
| RES-IT-04 | V1/V6 | RES-BE-05, RES-IT-03 | Первоначальная приёмка SSE. Текущий регрессионный сценарий проверяет WebSocket: коммит при handshake, две реплики, переподключение, монотонность клиента. RS-A11/12/19/21 | Выполнена |
| RES-IT-05 | V3/V4/V5 | RES-BE-06, RES-IT-01, RES-INT-02 | Реальные PostgreSQL/broker: stale basis, no-op CAS/replay, смена outcome при равном score, чужой материал, senior appeal lineage, late completion и crash окна receipt. RS-A06–09/22/27/28; никакого двойного вклада/нового publishedAt при no-op | Выполнена |

Критерий исправления P2 от 4 декабря 2026 года для RES-IT-04. После первого снимка PostgreSQL разрывает соединение `LISTEN` и запрещает повторный вход слушателя. Results публикует следующую версию через штатное соединение записи. Уже открытый WebSocket получает новые баллы на ближайшем проходе независимой сверки с интервалом 10 секунд. [Регрессионный сценарий](../../../tests/integration/Results.Persistence.Tests/SnapshotEventsTests.cs) · [Замечание](https://github.com/SlnkvDns/matigr/pull/1#discussion_r4794806325).

## End-to-end и порядок приёмки

| ID | Сценарий | Зависимости | Проверяемый результат | Статус |
| --- | --- | --- | --- | --- |
| RES-E2E-01 | V1 | CHK-E2E-01, RES-FE-02, RES-IT-03 | Общий V1 с анонимным и командным экранами: совпадают опубликованные scores/total/rank. Текущий runtime-скрипт проверяет публикацию по WebSocket, условный GET и переподключение | Выполнена |
| RES-E2E-02 | V4 | RES-E2E-01, APL-FE-03, APL-INT-03, APL-IT-03, RES-INT-03 | Через реальную апелляцию изменить вердикт/баллы, проверить замену вклада и места нескольких команд/1,1,2. Проверить no-op без нового publishedAt и сохранённую историю. Это gate таблицы V4; полное закрытие процесса проверяет APL-E2E-03 | Выполнена |
| RES-E2E-03 | V6 | RES-E2E-01, RES-IT-02, RES-IT-04 | Браузер отключён при обновлении, API/broker restarted, уведомление пропущено: после reconnect GET восстанавливает итоговую версию. Повтор событий не меняет total/version/publication повторно. Измерить snapshot/transaction smoke и записать ограничение Q10 без выдуманного нагрузочного порога | Выполнена |

Приёмка вертикально: V0 foundations → V1 CHK-E2E-01 + RES-E2E-01 → V3 no-op с Appeals → V4 RES-E2E-02 + APL-E2E-03 → V5 senior lineage → V6 RES-E2E-03. Исправление API/схемы в одной задаче обязательно повторяет соответствующие consumer checks.

Готовность Results: все строки приняты, RS-A01–RS-A31 покрыты, таблица анонимна и согласована с опубликованными результатами, нет stale overwrite/двойного начисления, Q09/Q10/Q13 решения и ограничения отражены в документах. Приёмка первоначального MVP завершена; доказательства приведены в журнале и V1–V6.
