@echo off
rem GiriBio3DViz for Windows: the first run creates a private Python environment in .venv (needs internet, a few minutes);
rem later runs start at once. Needs Python 3.10 to 3.13 from https://www.python.org (tick "Add python.exe to PATH").
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  echo Setting up GiriBio3DViz for the first time...
  where py >nul 2>nul && (py -3 -m venv .venv) || (python -m venv .venv)
  if not exist ".venv\Scripts\python.exe" (
    echo Could not create a Python environment. Install Python 3.12 from https://www.python.org and try again.
    pause
    exit /b 1
  )
  ".venv\Scripts\python.exe" -m pip install --upgrade pip
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 (
    echo Installing the dependencies failed. See INSTALL.md, Troubleshooting.
    pause
    exit /b 1
  )
)
".venv\Scripts\python.exe" -m giribio3dviz %*
if errorlevel 1 pause
