@echo off
cd /d "%~dp0"
start "" http://localhost:8130
python serve.py 8130
