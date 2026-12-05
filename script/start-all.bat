@echo off
setlocal enabledelayedexpansion
:: ============================================================
:: CHARON V2 - MASTER ORCHESTRATION SCRIPT
:: ============================================================
:: Auto-navigate to project root
cd /D "%~dp0..\"

echo ===========================================================
echo   CHARON V2 - DECENTRALIZED AI ROUTING SYSTEM
echo ===========================================================
echo.
echo   PREREQUISITES:
echo   1. Run: npx hardhat run script/deployAllBaseSepolia.js --network baseSepolia
echo   2. Run: npx hardhat run script/deploy-dc.js --network ethereumSepolia
echo   3. Update .env with contract addresses
echo.
echo   Press any key to continue, Ctrl+C to abort.
echo ===========================================================
pause

echo.
echo [1/8] Killing old processes...
taskkill /F /IM node.exe /T >nul 2>&1
set PORTS=8545 8546 8547 8553 8554 8566 8567 8568 8569 8570 3000 3001
for %%p in (%PORTS%) do (
    for /f "tokens=5" %%a in ('netstat -ano ^| findstr ":%%p" ^| findstr "LISTENING"') do (
        taskkill /PID %%a /F >nul 2>&1
    )
)
echo    Done.

echo.
echo [2/8] Starting 10 LOCAL Relay Nodes...
start "RC1"  cmd /k "npx hardhat node --port 8545"
start "RC2"  cmd /k "npx hardhat node --port 8546"
start "RC3"  cmd /k "npx hardhat node --port 8547"
start "RC4"  cmd /k "npx hardhat node --port 8553"
start "RC5"  cmd /k "npx hardhat node --port 8554"
start "RC6"  cmd /k "npx hardhat node --port 8566"
start "RC7"  cmd /k "npx hardhat node --port 8567"
start "RC8"  cmd /k "npx hardhat node --port 8568"
start "RC9"  cmd /k "npx hardhat node --port 8569"
start "RC10" cmd /k "npx hardhat node --port 8570"

echo.
echo    Wait for ALL 10 nodes to show "Started HTTP and WebSocket JSON-RPC server"
echo    Then press any key to continue.
pause

echo.
echo [3/8] Deploying contracts to local nodes...
for /L %%i in (1,1,10) do (
    call npx hardhat run script/deploy.js --network relayChain%%i
)

echo.
echo ===========================================================
echo    UPDATE .ENV NOW:
echo    1. Copy "NewRelayRegistry" address -> LOCAL_REGISTRY_ADDRESS
echo    2. Copy "OptimisticModelRegistry" address -> OPTIMISTIC_REGISTRY_ADDRESS
echo    3. Save .env
echo ===========================================================
pause

echo.
echo [4/8] Registering relays and watchtower...
call npx hardhat run script/registerRelays.js --network relayChain1
call npx hardhat run script/registerWatchtower.js --network relayChain1

echo.
echo [5/8] Starting Echo API (Web2 Oracle)...
start "Echo_API" cmd /k "color 0F && title [Web2] Echo API && node script/echo_api.js"
timeout /t 2 >nul

echo.
echo [6/8] Starting Aggregator Server (FedAvg Leader)...
start "Aggregator" cmd /k "color 0E && title [Server] Aggregator && set ENABLE_EXPERIMENT_ONCHAIN=1&& node script/aggregator_server.js"
timeout /t 3 >nul

echo.
echo [7/8] Starting Watchtower + 29 Edge Workers...
start "Watchtower" cmd /k "color 0A && title [Main] Watchtower && node script/watchtower.js"
timeout /t 2 >nul

echo    Spawning 29 Edge Workers...
for /L %%i in (1,1,29) do (
    set WORKER_ID=%%i
    start /b node script/watchtower_worker.js !WORKER_ID!
)
echo    Done.

echo.
echo [8/8] Starting Challenger + Provers...
start "Challenger" cmd /k "color 0C && title [Bot] Challenger && node script/challenger.js"
start "Prover_SC2RC" cmd /k "color 0B && title [Prover] SC to RC && node script/prover-sc2rc.js"
start "Prover_RC2DC" cmd /k "color 0D && title [Prover] RC to DC && node script/prover-rc2dc.js"

echo.
echo ===========================================================
echo   ALL SERVICES STARTED!
echo ===========================================================
