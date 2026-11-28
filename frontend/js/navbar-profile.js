/**
 * Shared Navbar & User Profile Controller
 * DocuFlow Electronic Mailbox & Document Flow System
 * Unifies topbar search and profile dropdown across all pages.
 */
(function () {
    "use strict";

    const ROLE_LABELS = {
        admin: "ผู้ดูแลระบบ (Admin)",
        document_officer: "เจ้าหน้าที่รับเอกสาร",
        faculty_staff: "อาจารย์ / บุคลากร",
        executive: "ผู้บริหาร",
        branch_head: "หัวหน้าสาขา",
        responsible_person: "ผู้รับผิดชอบเรื่อง",
    };

    function initNavbarProfile() {
        if (document.getElementById("headDemo")?.hidden === false) return;
        const userRoleDisplay = document.getElementById("userRoleDisplay");
        const userRoleDot = document.getElementById("userRoleDot");
        const roleMenuBtn = document.getElementById("roleMenuBtn");
        const roleDropdown = document.getElementById("roleDropdown");
        const logoutBtn = document.getElementById("logoutBtn");
        const globalSearch = document.getElementById("globalSearch");
        const userRoleDropdownTitle = document.getElementById("userRoleDropdownTitle");
        const userRoleDropdownEmail = document.getElementById("userRoleDropdownEmail");

        let savedRole = (localStorage.getItem("docuflow_role") || "").toLowerCase().trim();
        if (savedRole === "staff") savedRole = "faculty_staff"; // ชื่อ Role เก่า
        const savedUser = localStorage.getItem("docuflow_user") || "";
        const currentPath = window.location.pathname.toLowerCase();
        const knownRoles = ["admin", "executive", "document_officer", "branch_head", "responsible_person", "faculty_staff"];
        if (!window.getDocuFlowAuthToken?.() || !knownRoles.includes(savedRole)) {
            if (currentPath.includes("register.html") || currentPath.includes("dashboard.html") || currentPath.includes("head-reviews.html")) {
                window.location.replace("login.html");
                return;
            }
        }

        const canRegister = ["document_officer", "admin"].includes(savedRole);
        document.querySelectorAll('a[href="register.html"]').forEach(link => {
            link.hidden = !canRegister;
        });
        if (currentPath.endsWith("/register.html") && !canRegister) {
            const form = document.getElementById("registerForm");
            if (form) form.hidden = true;
            window.location.replace(knownRoles.includes(savedRole) ? "dashboard.html" : "login.html");
            return;
        }

        // หัวหน้าสาขา: หน้าพิจารณาเอกสารเป็นหน้าแรก (โลโก้ + เมนูแรก) และ Dashboard เป็น "ทะเบียนเอกสาร"
        if (savedRole === "branch_head") {
            document.querySelectorAll("a.brand").forEach(link => { link.href = "head-reviews.html"; });
            const nav = document.querySelector(".nav-links");
            if (nav) {
                let reviewLink = nav.querySelector('a[href="head-reviews.html"]');
                if (!reviewLink) {
                    reviewLink = document.createElement("a");
                    reviewLink.href = "head-reviews.html";
                    reviewLink.textContent = "พิจารณาเอกสาร";
                }
                reviewLink.hidden = false;
                nav.prepend(reviewLink);
                nav.querySelectorAll('a[href="dashboard.html"]').forEach(link => {
                    link.textContent = "ทะเบียนเอกสาร";
                });
            }
        }

        const roleLabel = ROLE_LABELS[savedRole] || savedRole || "ไม่ระบุบทบาท";

        // Update profile button display
        if (userRoleDisplay) {
            const displayText = `${roleLabel} (${savedUser || "-"})`;
            userRoleDisplay.textContent = displayText;
            userRoleDisplay.title = displayText;
            if (roleMenuBtn) {
                roleMenuBtn.title = `${displayText} (คลิกเพื่อดูข้อมูลผู้ใช้และออกจากระบบ)`;
            }
        }

        // Update dot color based on role
        if (userRoleDot) {
            userRoleDot.className = "profile-icon";
            if (savedRole === "admin") {
                userRoleDot.classList.add("role-admin");
            } else if (savedRole === "executive") {
                userRoleDot.classList.add("role-executive");
            } else if (savedRole === "document_officer") {
                userRoleDot.classList.add("role-officer");
            } else if (savedRole === "responsible_person") {
                userRoleDot.classList.add("role-responsible");
            } else {
                userRoleDot.classList.add("role-staff");
            }
        }

        // Update dropdown header info
        if (userRoleDropdownTitle) {
            userRoleDropdownTitle.textContent = roleLabel;
        }
        if (userRoleDropdownEmail) {
            userRoleDropdownEmail.textContent = savedUser || "ผู้ใช้งานระบบ DocuFlow";
        }

        // Toggle profile dropdown menu
        if (roleMenuBtn && roleDropdown) {
            roleMenuBtn.onclick = function (e) {
                e.stopPropagation();
                const isExpanded = roleMenuBtn.getAttribute("aria-expanded") === "true";
                roleMenuBtn.setAttribute("aria-expanded", String(!isExpanded));
                roleDropdown.hidden = isExpanded;
            };

            document.addEventListener("click", function (e) {
                if (!roleMenuBtn.contains(e.target) && !roleDropdown.contains(e.target)) {
                    roleMenuBtn.setAttribute("aria-expanded", "false");
                    roleDropdown.hidden = true;
                }
            });
        }

        // Handle Logout
        if (logoutBtn) {
            logoutBtn.onclick = function (e) {
                e.preventDefault();
                localStorage.removeItem("docuflow_role");
                localStorage.removeItem("docuflow_user");
                localStorage.removeItem("docuflow_access_token");
                localStorage.removeItem("docuflow_id_token");
                localStorage.removeItem("access_token");
                localStorage.removeItem("id_token");
                window.location.href = "login.html";
            };
        }

        // Cross-page search: redirect to dashboard.html with query if user presses Enter
        if (globalSearch && !currentPath.endsWith("dashboard.html")) {
            globalSearch.addEventListener("keydown", function (e) {
                if (e.key === "Enter") {
                    e.preventDefault();
                    const query = encodeURIComponent(globalSearch.value.trim());
                    window.location.href = `dashboard.html${query ? `?search=${query}` : ""}`;
                }
            });
        }
    }

    if (document.readyState === "loading") {
        document.addEventListener("DOMContentLoaded", initNavbarProfile);
    } else {
        initNavbarProfile();
    }

    window.initNavbarProfile = initNavbarProfile;
})();
